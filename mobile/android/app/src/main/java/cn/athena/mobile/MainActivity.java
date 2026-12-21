package cn.athena.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.Dialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.drawable.ColorDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.*;
import android.view.inputmethod.InputMethodManager;
import android.widget.*;
import android.database.sqlite.SQLiteException;
import java.util.ArrayList;
import java.util.List;

public final class MainActivity extends Activity {
    Workspace db;
    LabClient lab;
    SharedPreferences local;
    private Ui ui;
    private WorkPages work;
    private LibraryPages library;
    private ChatPages chat;
    private SettingsPages settings;
    private Chrome chrome;
    LinearLayout header,body,footer,alerts;
    ScrollView scroller;
    Dialog sheet;
    private Dialog confirmation;
    private FrameLayout root;
    private final List<Route> stack=new ArrayList<>();
    long selectedChat,exportId;
    final Handler handler=new Handler(Looper.getMainLooper());
    boolean labBusy;
    private boolean resumedBefore;
    LabClient.Snapshot live;
    String labError="";
    static final int IMPORT=21, EXPORT=22, NOTIFICATIONS=23;
    static final class Route {
        final String page;
        final long id;
        String query="";
        int filter,scroll;
        Route(String name,long id){page=name;this.id=id;}
    }

    @Override public void onCreate(Bundle saved){
        super.onCreate(saved);
        db=Workspace.open(this);
        local=getSharedPreferences("local-settings",MODE_PRIVATE);
        lab=new LabClient(this);
        ui=new Ui(this);work=new WorkPages(this);library=new LibraryPages(this);chat=new ChatPages(this);
        settings=new SettingsPages(this);chrome=new Chrome(this);
        selectedChat=local.getLong("last_chat",1);
        root=new FrameLayout(this);root.setBackgroundColor(ui.bg);
        setContentView(root);
        setupInsets();
        ReminderReceiver.channels(this);
        if(saved!=null) {
            exportId=saved.getLong("export");
            for(int i=0;i<saved.getInt("count");i++){
                Route r=new Route(saved.getString("p"+i,"work"),saved.getLong("i"+i));
                r.filter=saved.getInt("f"+i);r.query=saved.getString("q"+i,"");r.scroll=saved.getInt("s"+i);
                stack.add(r);
            }
        }
        if(stack.isEmpty())stack.add(new Route("work",0));
        if(saved==null && fromNotice(getIntent()))return;
        render();
    }

    private void setupInsets(){
        Window w=getWindow();
        if(Build.VERSION.SDK_INT>=30){
            w.setDecorFitsSystemWindows(false);
            int nav=WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            root.post(()->{
                WindowInsetsController controls=w.getInsetsController();
                if(controls!=null)controls.setSystemBarsAppearance(ui.dark?0:nav,nav);
            });
            root.setOnApplyWindowInsetsListener((v,insets)->{
                Insets s=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                v.setPadding(s.left,s.top,s.right,s.bottom);return WindowInsets.CONSUMED;
            });
        } else {
            w.setStatusBarColor(ui.bg);w.setNavigationBarColor(ui.card);
            if(!ui.dark){
                View decor=w.getDecorView();
                decor.setSystemUiVisibility(decor.getSystemUiVisibility()|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
            }
            root.setFitsSystemWindows(true);
        }
        if(Build.VERSION.SDK_INT>=33)getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
            android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,this::back);
    }

    @Override protected void onNewIntent(Intent i){
        super.onNewIntent(i);setIntent(i);fromNotice(i);
    }
    private boolean fromNotice(Intent i) {
        if(i==null||!ReminderReceiver.OPEN.equals(i.getAction()))return false;
        long id=ReminderReceiver.id(i);
        if(!ReminderReceiver.isOwnTap(this,i))return false;
        setIntent(new Intent(Intent.ACTION_MAIN));
        Workspace.Bell bell=db.bell(id);
        closeDialogs();stack.clear();stack.add(new Route("work",0));
        if(bell!=null&&"due".equals(bell.state)){
            Workspace.Task task=db.task(bell.task);
            if(Rules.notifyFor(task.status,task.delivery,bell.doc,bell.doc!=0)){
                stack.add(new Route("task",task.id));
                if(bell.doc!=0)stack.add(new Route("read",bell.doc));
                render();return true;
            }
        }
        render();toast("这条提醒已处理或已过期");return true;
    }
    @Override protected void onSaveInstanceState(Bundle out){
        saveScroll();out.putInt("count",stack.size());out.putLong("export",exportId);
        for(int i=0;i<stack.size();i++){
            Route r=stack.get(i);
            out.putString("p"+i,r.page);out.putLong("i"+i,r.id);out.putString("q"+i,r.query);
            out.putInt("f"+i,r.filter);out.putInt("s"+i,r.scroll);
        }
        super.onSaveInstanceState(out);
    }
    private final Runnable dueCheck=new Runnable(){
        @Override public void run(){
            if(ReminderReceiver.foreground()!=MainActivity.this)return;
            ReminderReceiver.reconcile(MainActivity.this,false);nextCheck();
        }
    };
    void nextCheck(){
        handler.removeCallbacks(dueCheck);
        for(Workspace.Bell b:db.bells())if(b.state.equals("waiting")){
            handler.postDelayed(dueCheck,Math.max(150,b.at-System.currentTimeMillis()+40));return;
        }
    }
    @Override protected void onResume(){
        super.onResume();ReminderReceiver.foreground(this);ReminderReceiver.reconcile(this,true);nextCheck();
        if(resumedBefore&&!stack.isEmpty()&&sheet==null){
            String page=route().page;
            if(page.equals("reminders")||page.equals("work")||page.equals("task")||page.equals("settings")||page.equals("lab"))refresh();
        }
        resumedBefore=true;
    }
    @Override protected void onPause(){
        if(ReminderReceiver.foreground()==this)ReminderReceiver.foreground(null);
        if(live!=null&&activeConfirmation()!=null&&route().page.equals("lab"))confirmation.dismiss();
        live=null;
        handler.removeCallbacks(dueCheck);super.onPause();
    }
    @Override protected void onDestroy(){handler.removeCallbacksAndMessages(null);closeDialogs();super.onDestroy();}
    // API 33+ uses the native callback registered in setupInsets. Older Android still calls this method.
    @android.annotation.SuppressLint("GestureBackNavigation")
    @Override public void onBackPressed(){back();}
    Dialog activeConfirmation(){return confirmation!=null&&confirmation.isShowing()?confirmation:null;}
    void back(){
        if(activeConfirmation()!=null){confirmation.cancel();return;}
        if(sheet!=null&&sheet.isShowing()){closeSheet();return;}
        if(route().page.equals("lab"))live=null;
        if(stack.size()>1){
            hideKeyboard();stack.remove(stack.size()-1);render();
        }else if(!route().page.equals("work"))tab("work");
        else moveTaskToBack(true);
    }
    Route route(){return stack.get(stack.size()-1);}
    boolean rootPage(){return stack.size()==1;}
    private void saveScroll(){if(scroller!=null&&!stack.isEmpty())route().scroll=scroller.getScrollY();}
    void tab(String page){
        closeDialogs();hideKeyboard();stack.clear();
        stack.add(new Route(page,page.equals("chat")?selectedChat:0));render();
    }
    void thread(long id){
        db.chat(id);selectedChat=id;local.edit().putLong("last_chat",id).apply();tab("chat");
    }
    void push(String page,long id){
        closeDialogs();hideKeyboard();saveScroll();
        if(page.equals(route().page)&&id==route().id){render();return;}
        for(int i=0;i<stack.size();i++){
            Route r=stack.get(i);
            if(page.equals(r.page)&&id==r.id){
                while(stack.size()>i+1)stack.remove(stack.size()-1);
                render();return;
            }
        }
        stack.add(new Route(page,id));render();
    }
    void refresh(){saveScroll();render();}
    void render(){
        if(isFinishing()||isDestroyed())return;
        root.removeAllViews();
        LinearLayout container=ui.col();container.setBackgroundColor(ui.bg);
        int available=getResources().getConfiguration().screenWidthDp;
        FrameLayout.LayoutParams p=new FrameLayout.LayoutParams(available>760?ui.dp(740):Ui.FULL,Ui.FULL,Gravity.CENTER_HORIZONTAL);
        root.addView(container,p);
        header=ui.add(container,ui.pad(ui.row(),8,2,8,2));header.setMinimumHeight(ui.dp(55));
        alerts=ui.add(container,ui.col());
        scroller=ui.add(container,new ScrollView(this),Ui.FULL,0,1);
        scroller.setFillViewport(true);scroller.setClipToPadding(false);
        body=ui.pad(ui.col(),18,7,18,28);scroller.addView(body,new ScrollView.LayoutParams(Ui.FULL,Ui.WRAP));
        footer=ui.add(container,ui.col());footer.setVisibility(View.GONE);
        Route current=route();
        switch(current.page){
            case "work":work.home();break;
            case "all":work.all();break;
            case "task":work.detail(current.id);break;
            case "chat":chat.room(current.id);break;
            case "library":library.list();break;
            case "read":library.read(current.id);break;
            case "settings":settings.profile();break;
            case "reminders":settings.reminders();break;
            case "lab":settings.lab();break;
            default:throw new IllegalStateException("Unknown page");
        }
        if(rootPage())chrome.navigation(container);
        ScrollView area=scroller;
        area.post(()->{
            if(area!=scroller)return;
            if(current.page.equals("chat")&&current.scroll==0)area.fullScroll(View.FOCUS_DOWN);
            else area.scrollTo(0,current.scroll);
        });
        hideKeyboard();
    }
    void onDue(Workspace.Bell b) {
        if(isFinishing()||isDestroyed()||stack.isEmpty())return;
        Route r=route();
        if(r.page.equals("reminders")||r.page.equals("work")||(r.page.equals("task")&&r.id==b.task)){refresh();return;}
        if(ReminderReceiver.quiet(this))return;
        if(r.page.equals("read")&&r.id==b.doc)return;
        chrome.banner(b);
    }
    void quick(){chrome.quick();}
    void createTask(String text,long thread,long doc,boolean clearDraft){work.create(text,thread,doc,clearDraft);}
    void remind(Workspace.Task task){settings.addReminder(task);}
    void toBell(Workspace.Bell b){push(b.doc==0?"task":"read",b.doc==0?b.task:b.doc);}
    void read(long doc){push("read",doc);}
    void task(long id){push("task",id);}
    void toast(String message){Toast.makeText(this,message,Toast.LENGTH_SHORT).show();}
    void guard(Runnable action){
        try{action.run();}
        catch(IllegalArgumentException e){toast(e.getMessage()==null?"操作未完成，请核对输入":e.getMessage());}
        catch(SQLiteException e){toast("未能保存到本机，请检查存储空间");}
    }
    void mutate(Runnable action){
        List<Workspace.Bell> old=db.bells();
        action.run();ReminderReceiver.clearClosed(this,old);nextCheck();
    }
    void hideKeyboard(){
        if(root!=null)getSystemService(InputMethodManager.class).hideSoftInputFromWindow(root.getWindowToken(),0);
    }
    void closeSheet(){if(sheet!=null){sheet.dismiss();sheet=null;}}
    private void closeDialogs(){
        closeSheet();
        if(confirmation!=null){confirmation.dismiss();confirmation=null;}
    }
    LinearLayout sheet(String title){
        closeSheet();hideKeyboard();
        Dialog d=new Dialog(this);sheet=d;d.requestWindowFeature(Window.FEATURE_NO_TITLE);
        Window w=d.getWindow();w.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        w.setGravity(Gravity.BOTTOM);w.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        LinearLayout wrapper=ui.pad(ui.col(),16,8,16,18);wrapper.setBackground(ui.round(ui.card,24,0));
        LinearLayout head=ui.add(wrapper,ui.row());
        ui.grow(head,ui.title(title));ui.add(head,ui.icon(R.drawable.ic_x,ui.muted,"关闭面板",this::closeSheet),48,48);
        ScrollView s=ui.add(wrapper,new ScrollView(this));
        LinearLayout contents=ui.pad(ui.col(),1,5,1,10);s.addView(contents);
        d.setContentView(wrapper);d.setCanceledOnTouchOutside(true);
        d.setOnDismissListener(x->{if(sheet==d)sheet=null;});
        d.show();w.setLayout(Math.min(getResources().getDisplayMetrics().widthPixels,ui.dp(580)),Ui.WRAP);
        return contents;
    }
    void confirm(String title,String message,String label,Runnable action){
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle(title).setMessage(message)
                .setNegativeButton("取消",null).setPositiveButton(label,null).create();
        confirmation=dialog;dialog.show();
        dialog.getButton(AlertDialog.BUTTON_NEGATIVE).requestFocus();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->guard(()->{action.run();dialog.dismiss();}));
    }
    @Override protected void onActivityResult(int request,int result,Intent intent){
        super.onActivityResult(request,result,intent);
        if(result==RESULT_OK&&intent!=null&&intent.getData()!=null)library.fileChosen(request,intent.getData());
    }
    @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] grants){
        super.onRequestPermissionsResult(request,permissions,grants);
        if(request==NOTIFICATIONS){refresh();toast(ReminderReceiver.enabled(this)?"系统通知已开启":"仍可在工作页查看提醒");}
    }
}
