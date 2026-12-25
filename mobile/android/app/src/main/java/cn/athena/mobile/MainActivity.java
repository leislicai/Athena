package cn.athena.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.Dialog;
import android.content.Intent;
import android.content.Context;
import android.content.res.Configuration;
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
    VoiceInput voice;
    Personal personal;
    Models models;
    ModelPages connections;
    PersonalPages people;
    SchedulePages schedules;
    FilePages files;
    boolean refreshWhenFree;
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
        long focus;
        boolean pinned,goalOnly,filesOnly;
        Route(String name,long id){page=name;this.id=id;}
    }

    @Override protected void attachBaseContext(Context base){
        String theme=base.getSharedPreferences("local-settings",MODE_PRIVATE).getString("theme","system");
        if(!"system".equals(theme)){
            Configuration config=new Configuration();
            config.uiMode="dark".equals(theme)?Configuration.UI_MODE_NIGHT_YES:Configuration.UI_MODE_NIGHT_NO;
            base=base.createConfigurationContext(config);
        }
        super.attachBaseContext(base);
    }

    @Override public void onCreate(Bundle saved){
        super.onCreate(saved);
        db=Workspace.open(this);
        local=getSharedPreferences("local-settings",MODE_PRIVATE);
        personal=new Personal(db);models=new Models(this);
        connections=new ModelPages(this);people=new PersonalPages(this);schedules=new SchedulePages(this);files=new FilePages(this);
        lab=new LabClient(this);
        ui=new Ui(this);work=new WorkPages(this);library=new LibraryPages(this);chat=new ChatPages(this);
        settings=new SettingsPages(this);chrome=new Chrome(this);voice=new VoiceInput(this);
        selectedChat=local.getLong("last_chat",1);
        root=new FrameLayout(this);root.setBackgroundColor(ui.bg);
        setContentView(root);
        setupInsets();
        ReminderReceiver.channels(this);
        if(saved!=null) {
            exportId=saved.getLong("export");files.exportFormat=saved.getString("format","");
            for(int i=0;i<saved.getInt("count");i++){
                Route r=new Route(saved.getString("p"+i,"work"),saved.getLong("i"+i));
                r.filter=saved.getInt("f"+i);r.query=saved.getString("q"+i,"");r.scroll=saved.getInt("s"+i);
                r.focus=saved.getLong("m"+i);r.pinned=saved.getBoolean("pin"+i);r.goalOnly=saved.getBoolean("goal"+i);r.filesOnly=saved.getBoolean("files"+i);
                stack.add(r);
            }
        }
        if(stack.isEmpty())stack.add(new Route("chat",selectedChat));
        if(saved==null && fromNotice(getIntent()))return;
        render();
    }

    private void setupInsets(){
        Window w=getWindow();
        if(Build.VERSION.SDK_INT>=30){
            w.setDecorFitsSystemWindows(false);
            int nav=WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS|WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS;
            root.post(()->{
                WindowInsetsController controls=w.getInsetsController();
                if(controls!=null)controls.setSystemBarsAppearance(ui.dark?0:nav,nav);
            });
            root.setOnApplyWindowInsetsListener((v,insets)->{
                Insets s=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                v.setPadding(s.left,s.top,s.right,s.bottom);
                View bar=root.findViewWithTag("bottom-navigation");
                if(bar!=null)bar.setVisibility(insets.isVisible(WindowInsets.Type.ime())?View.GONE:View.VISIBLE);
                return WindowInsets.CONSUMED;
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
        if(i!=null&&WorkNotices.OPEN.equals(i.getAction())&&ReminderReceiver.isOwnTap(this,i)){
            Workspace.Task task=WorkNotices.resolve(this,i,db);
            setIntent(new Intent(Intent.ACTION_MAIN));closeDialogs();stack.clear();stack.add(new Route("work",0));
            if(task==null)toast("这条提醒已处理或工作已有新版本");
            else{
                stack.add(new Route("task",task.id));
                if(Rules.REVIEW.equals(task.status))stack.add(new Route("read",task.delivery));
                WorkNotices.dismiss(this,task.id);
            }
            render();return true;
        }
        if(i!=null&&Schedules.OPEN.equals(i.getAction())&&ReminderReceiver.isOwnTap(this,i)){
            long rule=Schedules.id(i);setIntent(new Intent(Intent.ACTION_MAIN));
            closeDialogs();stack.clear();stack.add(new Route("work",0));stack.add(new Route("schedules",0));
            if(schedules.items.get(rule)!=null)stack.add(new Route("schedule",rule));else toast("定时任务已移除");
            render();return true;
        }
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
        saveScroll();out.putInt("count",stack.size());out.putLong("export",exportId);out.putString("format",files.exportFormat);
        for(int i=0;i<stack.size();i++){
            Route r=stack.get(i);
            out.putString("p"+i,r.page);out.putLong("i"+i,r.id);out.putString("q"+i,r.query);
            out.putLong("m"+i,r.focus);out.putBoolean("pin"+i,r.pinned);out.putBoolean("goal"+i,r.goalOnly);out.putBoolean("files"+i,r.filesOnly);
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
        long at=Long.MAX_VALUE;
        for(Workspace.Bell b:db.bells())if(b.state.equals("waiting"))at=Math.min(at,b.at);
        for(Schedules.Rule r:schedules.items.list())if(r.state.equals("active"))at=Math.min(at,r.at);
        if(at!=Long.MAX_VALUE)handler.postDelayed(dueCheck,Math.max(150,at-System.currentTimeMillis()+40));
    }
    @Override protected void onResume(){
        super.onResume();ReminderReceiver.foreground(this);ReminderReceiver.reconcile(this,true);nextCheck();
        if(resumedBefore&&!stack.isEmpty()&&sheet==null){
            String page=route().page;
            if(page.equals("reminders")||page.equals("work")||page.equals("task")||page.equals("settings")||page.equals("lab")||page.startsWith("schedule")||(page.equals("chat")||page.equals("study"))&&voice.canRedraw())refresh();
        }
        resumedBefore=true;
        voice.resumeCapture();
    }
    @Override protected void onPause(){
        voice.pause();
        if(ReminderReceiver.foreground()==this)ReminderReceiver.foreground(null);
        if(live!=null&&activeConfirmation()!=null&&route().page.equals("lab"))confirmation.dismiss();
        live=null;
        handler.removeCallbacks(dueCheck);super.onPause();
    }
    @Override protected void onDestroy(){voice.detach();handler.removeCallbacksAndMessages(null);closeDialogs();super.onDestroy();}
    @Override public void onWindowFocusChanged(boolean focused){
        super.onWindowFocusChanged(focused);
        if(voice!=null){if(focused)voice.resumeCapture();else voice.focusLost();}
    }
    // API 33+ uses the native callback registered in setupInsets. Older Android still calls this method.
    @android.annotation.SuppressLint("GestureBackNavigation")
    @Override public void onBackPressed(){back();}
    Dialog activeConfirmation(){return confirmation!=null&&confirmation.isShowing()?confirmation:null;}
    void back(){
        if(activeConfirmation()!=null){confirmation.cancel();return;}
        if(voice.busy()){voice.cancel();return;}
        if(sheet!=null&&sheet.isShowing()){closeSheet();return;}
        if(route().page.equals("lab"))live=null;
        if(stack.size()>1){
            hideKeyboard();stack.remove(stack.size()-1);render();
        }else if(!route().page.equals("chat"))tab("chat");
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
    void openMessage(long thread,long message){
        selectedChat=thread;local.edit().putLong("last_chat",thread).apply();
        closeDialogs();saveScroll();hideKeyboard();
        Route next=new Route("chat",thread);next.focus=message;
        next.filter=(int)(db.scalar("SELECT count(*) FROM messages WHERE thread_id=? AND id>?",thread,message)/40);
        stack.add(next);render();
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
            case "study":chat.study(current.id);break;
            case "settings":settings.profile();break;
            case "reminders":settings.reminders();break;
            case "lab":settings.lab();break;
            case "models":connections.models();break;
            case "mode":connections.lab();break;
            case "memory":people.memory();break;
            case "goals":people.goals();break;
            case "goal":people.goal(current.id);break;
            case "search":people.search();break;
            case "schedules":schedules.list();break;
            case "schedule":schedules.detail(current.id);break;
            case "folders":files.folders();break;
            case "folder":files.directory(current.id);break;
            case "licenses":connections.licenses();break;
            default:throw new IllegalStateException("Unknown page");
        }
        if(rootPage()){chrome.navigation(container);root.requestApplyInsets();}
        refreshWhenFree=false;
        ScrollView area=scroller;
        area.post(()->{
            if(area!=scroller)return;
            if(current.page.equals("chat")&&current.focus!=0){
                View hit=body.findViewWithTag("message-"+current.focus);
                if(hit!=null){area.scrollTo(0,Math.max(0,hit.getTop()-ui.dp(14)));hit.setBackground(ui.round(ui.tealTint,16,ui.teal));}
                current.focus=0;
            }else if((current.page.equals("chat")&&current.scroll==0&&db.messages(current.id,1).size()>0)||(current.page.equals("study")&&current.scroll==0))area.fullScroll(View.FOCUS_DOWN);
            else area.scrollTo(0,current.scroll);
        });
        hideKeyboard();
    }
    void onTurn(Assistant.Turn turn,boolean done){
        if(stack.isEmpty())return;
        Route r=route();
        TextView output=root.findViewWithTag("live-"+turn.reply);
        if(!done){
            if(output==null)return;
            boolean follow=!scroller.canScrollVertically(1);
            output.setText(turn.text.isEmpty()?turn.stage:turn.text);
            if(follow)scroller.post(()->{if(output.isAttachedToWindow())scroller.scrollTo(0,body.getHeight());});
            return;
        }
        if(!voice.canRedraw()||sheet!=null||activeConfirmation()!=null){refreshWhenFree=true;return;}
        if(r.page.equals("study")&&selectedChat==turn.chat)refreshMessage();
        else if(r.page.equals("chat")&&r.id==turn.chat||r.page.equals("task")&&turn.task!=null&&r.id==turn.task.id){
            if(r.page.equals("chat"))refreshMessage();
            else refresh();
        }else if(r.page.equals("chat"))refreshMessage();
        else if(rootPage()||r.page.equals("all")||r.page.equals("goal")||r.page.equals("goals"))refresh();
        if(turn.task!=null&&!turn.stopped&&!(r.page.equals("task")&&r.id==turn.task.id)&&!ReminderReceiver.quiet(this)){
            Workspace.Task task=db.task(turn.task.id);
            if(WorkNotices.actionable(task))chrome.resultNotice(task);
        }
    }
    private void refreshMessage(){
        EditText field=footer.findViewWithTag("composer");
        boolean editing=field!=null&&field.hasFocus();
        int start=editing?field.getSelectionStart():0,end=editing?field.getSelectionEnd():0;
        if(!scroller.canScrollVertically(1)){route().scroll=0;render();}else refresh();
        if(editing){
            EditText next=footer.findViewWithTag("composer");
            if(next!=null&&next.requestFocus()){
                if(start>=0&&end>=0)next.setSelection(Math.min(start,next.length()),Math.min(end,next.length()));
                next.post(()->{
                    if(next.isAttachedToWindow()&&next.hasFocus())
                        getSystemService(InputMethodManager.class).showSoftInput(next,InputMethodManager.SHOW_IMPLICIT);
                });
            }
        }
    }
    void afterInteraction(){
        if(refreshWhenFree&&!isDestroyed()&&!isFinishing()&&sheet==null&&activeConfirmation()==null&&voice.canRedraw())refresh();
    }
    void onScheduled(Schedules.Rule rule,Schedules.Run receipt){
        if(isDestroyed()||isFinishing()||stack.isEmpty())return;
        Route r=route();
        if(!voice.canRedraw()||sheet!=null||activeConfirmation()!=null){refreshWhenFree=true;return;}
        if(receipt.sent&&r.page.equals("chat")&&r.id==rule.thread){
            refreshMessage();
        }else if(r.page.startsWith("schedule")){
            refresh();
        }else if(receipt.sent&&!ReminderReceiver.quiet(this)){
            alerts.removeAllViews();
            LinearLayout row=ui.add(alerts,ui.row());row.setBackgroundColor(ui.accent);
            ui.grow(row,ui.link("定时任务已更新 · 查看",()->push("schedule",rule.id)));
            ui.add(row,ui.icon(R.drawable.ic_x,ui.muted,"收起横幅",alerts::removeAllViews),48,48);
        }
        nextCheck();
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
        d.setOnDismissListener(x->{if(sheet==d)sheet=null;handler.post(this::afterInteraction);});
        d.show();w.setLayout(Math.min(getResources().getDisplayMetrics().widthPixels,ui.dp(580)),Ui.WRAP);
        return contents;
    }
    void confirm(String title,String message,String label,Runnable action){
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle(title).setMessage(message)
                .setNegativeButton("取消",null).setPositiveButton(label,null).create();
        confirmation=dialog;dialog.setOnDismissListener(v->handler.post(this::afterInteraction));dialog.show();
        dialog.getButton(AlertDialog.BUTTON_NEGATIVE).requestFocus();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->guard(()->{action.run();dialog.dismiss();}));
    }
    @Override protected void onActivityResult(int request,int result,Intent intent){
        super.onActivityResult(request,result,intent);
        if(request==VoiceInput.FILE){voice.file(result==RESULT_OK&&intent!=null?intent.getData():null);return;}
        if(result==RESULT_OK&&intent!=null&&intent.getData()!=null)files.chosen(request,intent.getData());
    }
    @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] grants){
        super.onRequestPermissionsResult(request,permissions,grants);
        if(request==VoiceInput.REQUEST){voice.permission(grants);return;}
        if(request==NOTIFICATIONS){refresh();toast(ReminderReceiver.enabled(this)?"系统通知已开启":"仍可在工作页查看提醒");}
    }
}
