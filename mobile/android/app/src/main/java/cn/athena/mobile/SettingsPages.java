package cn.athena.mobile;

import android.Manifest;
import android.app.DatePickerDialog;
import android.app.TimePickerDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.provider.Settings;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;

final class SettingsPages extends Ui {
    SettingsPages(MainActivity a){super(a);}

    @Override void profile(){
        top("我的","个人版");
        LinearLayout p=a.body;
        String name=a.local.getString("displayName","").trim();
        String assistant=a.local.getString("assistantName","Athena");
        LinearLayout title=add(p,panel()),identity=add(title,row());
        add(identity,tile(R.drawable.ic_user,violet,accent),47,47);gap(identity,13);
        LinearLayout heading=grow(identity,col());
        add(heading,limit(text(name.isEmpty()?"本机个人空间":name,21,ink,true),1));gap(heading,5);
        add(heading,small("我的助手 · "+assistant));
        add(identity,icon(R.drawable.ic_edit,secondary,"编辑称呼",this::names),48,48);
        gap(title,14);add(title,small("对话和资料保存在这台手机上。当前未连接账号，也不会自动同步到 Mac。"));
        section(p,"我的助手");LinearLayout ai=add(p,group());
        option(ai,R.drawable.ic_spark,"模型与连接",a.models.current().label()+" · 可添加自己的模型",()->a.push("models",0));
        option(ai,R.drawable.ic_mic,"语音输入设置","SenseVoice · "+LocalSpeech.label(a)+" · 本机转写",a.voice::settings);
        option(ai,R.drawable.ic_user,"个人记忆","管理偏好和习惯",()->a.push("memory",0));
        option(ai,R.drawable.ic_layers,"Athena 实验室",ModelPages.mode(a)+" · 旁聊对照",()->a.push("mode",0));
        section(p,"工作与提醒");LinearLayout list=add(p,group());
        option(list,R.drawable.ic_target,"长期目标","查看关联工作和已确认的成果",()->a.push("goals",0));
        option(list,R.drawable.ic_clock,"定时任务","提醒、日报和运行记录",()->a.push("schedules",0));
        option(list,R.drawable.ic_bell,"工作提醒",db.bells().size()+" 条未结束",()->a.push("reminders",0));
        preferences(list);
        section(p,"偏好与数据");LinearLayout more=add(p,group());
        option(more,dark?R.drawable.ic_moon:R.drawable.ic_sun,"外观",themeLabel(a.local.getString("theme","system")),this::theme);
        option(more,R.drawable.ic_library,"本机文件夹","管理只读访问和文件导入",()->a.push("folders",0));
        option(more,R.drawable.ic_checklist,db.example()==0?"体验示例工作":"查看示例工作","虚构的拜访任务和负责人",()->new WorkPages(a).example());
        option(more,R.drawable.ic_doc,"组件与许可","语音识别与本机模型",()->a.push("licenses",0));
        if(BuildConfig.DEBUG)option(more,R.drawable.ic_desktop,"隔离联调","只读写独立的电脑端示例工作",()->a.push("lab",0));
        gap(p,15);add(p,hint("默认在手机上处理。使用在线模型前，会请你核对发给服务商的文字。卸载或清除应用数据会清空本机内容，请先导出要保留的文件。"));
        gap(p,16);add(p,small("Athena Android · "+BuildConfig.VERSION_NAME+" 个人版"));
    }
    private void names(){
        LinearLayout p=a.sheet("编辑称呼");
        add(p,small("我的昵称"));gap(p,6);
        android.widget.EditText user=add(p,field("可留空",a.local.getString("displayName",""),24,1));
        gap(p,14);add(p,small("助手名称"));gap(p,6);
        android.widget.EditText assistant=add(p,field("Athena",a.local.getString("assistantName","Athena"),24,1));
        gap(p,16);add(p,action("保存",()->{
            String label=assistant.getText().toString().trim();
            a.local.edit().putString("displayName",user.getText().toString().trim())
                    .putString("assistantName",label.isEmpty()?"Athena":label).apply();
            a.closeSheet();a.refresh();
        }));
    }
    private String themeLabel(String id){
        return "dark".equals(id)?"深色":"light".equals(id)?"浅色":"跟随系统";
    }
    private void theme(){
        LinearLayout g=add(a.sheet("外观"),group());
        String current=a.local.getString("theme","system");
        for(String id:new String[]{"system","light","dark"}){
            option(g,id.equals(current)?R.drawable.ic_ok:id.equals("dark")?R.drawable.ic_moon:R.drawable.ic_sun,
                    themeLabel(id),null,()->{
                        a.closeSheet();
                        if(id.equals(current))return;
                        a.local.edit().putString("theme",id).apply();a.recreate();
                    });
        }
    }
    private void preferences(LinearLayout list){
        boolean enabled=ReminderReceiver.enabled(a), quiet=ReminderReceiver.quiet(a);
        String state=enabled?"系统通知已允许":"系统通知未开启";
        if(enabled&&(!ReminderReceiver.allows(a,ReminderReceiver.TIME)||!ReminderReceiver.allows(a,ReminderReceiver.WORK)))
            state="部分提醒渠道已关闭";
        option(list,R.drawable.ic_bell,state,"通知仅提示有新提醒，不含工作名称和正文",this::notificationSettings);
        option(list,quiet?R.drawable.ic_moon:R.drawable.ic_sun,quiet?"关闭免打扰":"开启免打扰",
                quiet?"当前仅保留工作页记录":"开启后隐藏系统通知和应用内横幅",()->{
                    ReminderReceiver.quiet(a,!quiet);a.refresh();
                });
    }
    private void notificationSettings(){
        if(Build.VERSION.SDK_INT>=33&&a.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED
                &&(!a.local.getBoolean("asked",false)||a.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS))){
            a.confirm("允许工作提醒？","允许后可收到计划、成果和定时任务更新。通知不含工作名称和正文。即使不允许，应用内仍会保留记录。",
                "继续",()->{
                    a.local.edit().putBoolean("asked",true).apply();
                    a.requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},MainActivity.NOTIFICATIONS);
                });return;
        }
        try{
            a.startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE,a.getPackageName()));
        }catch(ActivityNotFoundException error){a.toast("可在系统设置的应用通知中管理");}
    }
    void reminders(){
        top("提醒","仅此设备");
        LinearLayout p=a.body;
        boolean quiet=ReminderReceiver.quiet(a);
        add(p,hint(quiet?"已开启免打扰。到点后仍会在这里和工作页保留记录。":
            ReminderReceiver.enabled(a)?"后台提醒由系统调度，省电模式下可能延迟。":"系统通知未开启。回到应用时会补齐到点提醒。"));
        List<Workspace.Bell> bells=db.bells();
        if(bells.isEmpty()){
            empty(p,R.drawable.ic_clock,"暂时没有提醒","在未结束的工作详情里设置时间，到点后可以选择稍后再提醒。");
            add(p,soft("选择工作",()->a.push("all",0)));
        }else{
            for(String state:new String[]{"due","waiting"}){
                boolean due=state.equals("due");
                int count=(int)bells.stream().filter(b->b.state.equals(state)).count();
                if(count==0)continue;
                section(p,due?"已到时间":"即将提醒",count);
                for(Workspace.Bell b:bells){
                    if(!b.state.equals(state))continue;
                    LinearLayout box=add(p,panel());
                    fit(box,tag(timestamp(b.at),due?orange:teal,due?orangeTint:tealTint));gap(box,9);
                    add(box,text(b.title,17,ink,true));gap(box,5);
                    add(box,small(b.doc>0?"等待确认 · v"+db.doc(b.doc).version:"工作提醒"));gap(box,12);
                    TextView edit=soft(due?"稍后 10 分钟":"修改时间",()->{
                        if(due){ReminderReceiver.snooze(a,b.id);a.nextCheck();a.refresh();}
                        else addReminder(db.task(b.task));
                    });
                    add(box,pair(edit,action(b.doc>0?"查看成果":"查看工作",()->a.toBell(b))));
                    add(box,link(due?"结束提醒":"取消提醒",()->{
                        ReminderReceiver.close(a,b.id);a.nextCheck();a.refresh();
                    }));
                    gap(p,9);
                }
            }
        }
        section(p,"提醒方式");preferences(add(p,group()));
        gap(p,12);add(p,small("同一工作只保留一个提醒。工作确认或取消后会自动停止，查看提醒不会确认成果。"));
    }
    void addReminder(Workspace.Task task){
        LinearLayout p=a.sheet("设置提醒");
        add(p,text(task.title,17,ink,true));gap(p,6);
        add(p,small(Rules.REVIEW.equals(task.status)?"关联 v"+task.version+"，新版本生成后本提醒失效。":"关联本项工作，结束时自动停止。"));
        gap(p,13);LinearLayout box=add(p,group());
        option(box,R.drawable.ic_clock,"1 分钟后","适合在应用内试用",()->schedule(task,System.currentTimeMillis()+60_000L));
        option(box,R.drawable.ic_bell,"10 分钟后",null,()->schedule(task,System.currentTimeMillis()+Rules.TEN_MINUTES));
        option(box,R.drawable.ic_sun,"明天上午 9 点",null,()->schedule(task,LocalDateTime.now()
                .plusDays(1).toLocalDate().atTime(9,0).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()));
        option(box,R.drawable.ic_edit,"选择日期和时间",null,()->date(task));
        gap(p,13);add(p,hint("再次设置会替换此工作的原提醒。"+(ReminderReceiver.quiet(a)||!ReminderReceiver.enabled(a)?
                "当前只在应用内保留提醒。":"后台提醒可能受系统省电策略影响。")));
    }
    private void date(Workspace.Task task){
        LocalDateTime now=LocalDateTime.now();
        LocalDateTime next=now.plusMinutes(10);
        DatePickerDialog picker=new DatePickerDialog(a,(v,year,month,day)->{
            new TimePickerDialog(a,(clock,hour,minute)->a.guard(()->schedule(task,
                    LocalDateTime.of(year,month+1,day,hour,minute).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli())),
                    next.getHour(),next.getMinute(),true).show();
        },next.getYear(),next.getMonthValue()-1,next.getDayOfMonth());
        picker.getDatePicker().setMinDate(System.currentTimeMillis()-1000);
        picker.show();
    }
    private void schedule(Workspace.Task task,long at){
        a.mutate(()->{
            long bell=db.schedule(task.id,Rules.REVIEW.equals(task.status)?task.delivery:0,at);
            ReminderReceiver.arm(a,db.bell(bell));
        });
        a.closeSheet();a.refresh();
        a.toast("已设置提醒 · "+timestamp(at));
    }

    void lab(){
        top("隔离联调","调试包专用");
        LinearLayout p=a.body;
        if(!BuildConfig.DEBUG){add(p,hint("当前版本未启用联调。"));return;}
        add(p,hint("通过调试通道连接电脑上的临时工作库。只传送示例工作标识和固定决定，本机内容不会上传。服务重启后示例会重置。"));
        gap(p,14);
        if(a.labBusy)add(p,small("正在等待电脑端回执…"));
        else add(p,action("读取电脑端示例",()->request(null,false)));
        if(!a.labError.isEmpty()){gap(p,12);add(p,text(a.labError,14,danger,false));}
        LabClient.Snapshot s=a.live!=null?a.live:a.lab.cached();
        if(s==null){
            gap(p,20);add(p,hint("尚未读取示例。需要先启动独立联调服务并配置 adb reverse，端口为 18792。"));
            return;
        }
        gap(p,16);
        LinearLayout card=add(p,panel());
        boolean online=a.live!=null&&!a.labBusy;
        fit(card,tag(online?"电脑端回执":"缓存 · 只读",online?teal:orange,online?tealTint:orangeTint));
        gap(card,10);add(card,title(s.title));gap(card,7);
        add(card,small(Rules.label(s.status)+" · 示例待处理 "+s.pending+" · 修订号 "+s.revision));
        gap(card,16);divider(card);gap(card,16);
        add(card,text(s.name+" · v"+s.number,16,ink,true));gap(card,11);add(card,para(s.body));
        gap(card,14);add(card,small("读取于 "+timestamp(a.lab.cachedAt())));
        if(online&&Rules.REVIEW.equals(s.status)){
            gap(p,15);add(p,small("下列操作只会更改电脑上的示例。"));
            if(s.number==1){
                gap(p,10);add(p,soft("要求修改示例",()->a.confirm("要求修改 v1？","将向示例工作提交「请加一列负责人」，并生成 v2。","提交示例修改",()->request(s,false))));
            }
            gap(p,10);add(p,action("确认示例 v"+s.number,()->a.confirm("确认示例 v"+s.number+"？",
                    s.name+"\n\n将验收该版本并结束电脑端的示例工作。","确认 v"+s.number,()->request(s,true))));
        }
        if(!a.labBusy)add(p,link("清除联调缓存",()->{
            a.live=null;a.labError="";a.lab.clear();a.refresh();
        }));
    }
    private void request(LabClient.Snapshot s,boolean accept){
        if(a.labBusy||s!=null&&a.live!=s)return;
        a.labBusy=true;a.labError="";a.live=null;a.refresh();
        LabClient.Reply result=(snap,failure)->{
            if(a.isDestroyed()||a.isFinishing())return;
            a.labBusy=false;a.labError=failure==null?"":failure;
            if(a.route().page.equals("lab")&&ReminderReceiver.foreground()==a){a.live=snap;a.refresh();}
        };
        if(s==null)a.lab.load(result);else a.lab.decide(s,accept,result);
    }
}
