package cn.athena.mobile;

import android.app.DatePickerDialog;
import android.app.TimePickerDialog;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Arrays;
import java.util.List;

final class SchedulePages extends Ui {
    final Schedules items;
    SchedulePages(MainActivity a){super(a);items=new Schedules(db);}
    private String policy(String value){return value.equals("silent")?"仅记录":value.equals("exception")?"仅异常时发送":"每次发送";}
    boolean fromChat(long thread,String question,long reference){
        ScheduleRules.Draft draft=ScheduleRules.parse(question,System.currentTimeMillis(),thread,ZoneId.systemDefault());
        if(draft==null)return false;
        if(!"report".equals(draft.kind)){
            if(reference!=0)return false;
            edit(null,draft,thread,question);
            return true;
        }
        if(reference!=0){
            Workspace.Doc doc=db.doc(reference);
            if(doc.hidden||!Assistant.canRead(doc))throw new IllegalArgumentException("请引用一份可读取的资料");
            draft.scope="doc:"+doc.id;
        }else{
            List<Schedules.Scope> matches=items.matches(question);
            if(matches.size()==1)draft.scope=matches.get(0).key;
            else if(matches.size()>1||ScheduleRules.namedScope(question)){
                LinearLayout panel=a.sheet("选择定时汇总范围");
                boolean missing=matches.isEmpty();
                add(panel,hint(missing?"没找到唯一对应的名字。请指定要使用的目标、工作或资料版本。"
                        :"找到多个匹配项。请选择其中一个，每次运行只读取你选的范围。"));
                gap(panel,10);
                EditText filter=add(panel,field("查找目标、工作或资料","",100,1));gap(panel,10);
                LinearLayout group=add(panel,group());
                List<Schedules.Scope> choices=missing?items.scopes():matches;
                Runnable draw=()->{
                    group.removeAllViews();
                    for(Schedules.Scope s:choices)if(matches(s.label,filter.getText().toString())){
                        option(group,s.key.startsWith("doc:")?R.drawable.ic_doc:R.drawable.ic_target,s.label,null,()->{
                            draft.scope=s.key;
                            review(draft,thread,question);
                        });
                        if(group.getChildCount()>=40){
                            add(group,hint("最多列出 40 条，可输入更长的关键词缩小范围。"));break;
                        }
                    }
                    if(group.getChildCount()==0)add(group,hint("没有可选项。可以先导入资料，或修改对话中的要求。"));
                };
                watch(filter,s->draw.run());draw.run();
                return true;
            }
        }
        review(draft,thread,question);return true;
    }
    private void review(ScheduleRules.Draft draft,long thread,String question){
        if(draft.scope.startsWith("doc:"))draft.name="资料摘录";
        edit(null,draft,thread,question);
    }
    private String relative(long ms){
        String[] units={"天","小时","分钟","秒"};long[] lengths={86400000L,3600000L,60000L,1000L};
        for(int i=0;i<lengths.length;i++)if(ms%lengths[i]==0)return ms/lengths[i]+" "+units[i];
        return ms/1000+" 秒";
    }
    private String time(long at){
        LocalDateTime value=Instant.ofEpochMilli(at).atZone(ZoneId.systemDefault()).toLocalDateTime();
        return timestamp(at)+(value.getSecond()!=0?String.format(java.util.Locale.CHINA,":%02d",value.getSecond()):"");
    }
    private void create(){edit(null,new ScheduleRules.Draft(System.currentTimeMillis()+600000,1),0,"");}
    void list(){
        top("定时任务","本机执行");topIcon(R.drawable.ic_plus,"新建定时任务",this::create);
        LinearLayout p=a.body;
        List<Schedules.Rule> rules=items.list();
        if(rules.isEmpty()){
            empty(p,R.drawable.ic_clock,"让 Athena 按时提醒","可以直接在对话里说“30 秒后提醒我打卡”或“每天 18 点整理工作日报，附 Markdown 文件”。");
        }else{
            for(String state:new String[]{"active","paused","done"}){
                int n=(int)rules.stream().filter(x->x.state.equals(state)).count();
                if(n==0)continue;
                section(p,state.equals("active")?"已安排":state.equals("paused")?"已暂停":"已结束",n);
                LinearLayout group=add(p,group());
                for(Schedules.Rule r:rules)if(r.state.equals(state))option(group,R.drawable.ic_clock,r.title,
                    time(r.at)+" · "+r.label()+" · "+policy(r.policy),()->a.push("schedule",r.id));
            }
        }
        gap(p,16);add(p,action("新建定时任务",this::create));gap(p,14);
        add(p,hint("每次汇总重新读取手机上的工作状态，不会自动请求在线模型。系统省电策略可能推迟后台执行，下次打开会补记最近到期的一次。"));
        add(p,link("查看工作提醒",()->a.push("reminders",0)));
    }
    private void edit(Schedules.Rule old,ScheduleRules.Draft d,long chat,String source){
        LinearLayout p=a.sheet(old==null?"新建定时任务":"编辑定时任务");
        if(chat>0){add(p,hint("从这条消息提取了时间和任务，请核对后保存。\n"+Assistant.clip(source,160)));gap(p,8);}
        EditText name=add(p,field("提醒内容或汇总名称",d.name,500,3));name.setMinLines(1);gap(p,10);
        LinearLayout options=add(p,group());
        Runnable redraw=new Runnable(){
            public void run(){
                options.removeAllViews();
                boolean document=d.kind.equals("report")&&d.scope.startsWith("doc:");
                option(options,R.drawable.ic_spark,"任务内容",document?"固定版本资料摘录":d.kind.equals("report")?"本机工作汇总":"原文提醒",()->{
                    d.kind=d.kind.equals("report")?"reminder":"report";
                    if(d.kind.equals("reminder")){d.attachment=false;if(d.policy.equals("exception"))d.policy="always";d.scope="";}
                    run();
                });
                String trigger=d.delayMillis==0?time(d.at):"保存 "+relative(d.delayMillis)+" 后";
                option(options,R.drawable.ic_clock,"下次执行",trigger,()->pick(d,this));
                option(options,R.drawable.ic_history,"重复规则",ScheduleRules.label(d.repeat),()->{
                    int i=Arrays.asList(ScheduleRules.CODES).indexOf(d.repeat);
                    d.repeat=ScheduleRules.CODES[(i+1)%4];d.delayMillis=0;
                    if("weekdays".equals(d.repeat)){
                        LocalDateTime dt=Instant.ofEpochMilli(d.at).atZone(ZoneId.systemDefault()).toLocalDateTime();
                        d.at=ScheduleRules.workday(dt.toLocalDate()).atTime(dt.toLocalTime()).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli();
                    }run();
                });
                option(options,R.drawable.ic_bell,"通知方式",policy(d.policy),()->{
                    d.policy=d.policy.equals("always")?(d.kind.equals("report")?"exception":"silent"):d.policy.equals("exception")?"silent":"always";run();
                });
                if(!"silent".equals(d.policy))option(options,R.drawable.ic_chat,"发到",db.chat(d.thread).name,()->{
                    List<Workspace.Chat> chats=db.chats();String[] names=new String[chats.size()];
                    for(int i=0;i<names.length;i++)names[i]=chats.get(i).name;
                    new android.app.AlertDialog.Builder(a).setTitle("选择目标会话").setItems(names,(dialog,index)->{d.thread=chats.get(index).id;run();}).show();
                });
                if("report".equals(d.kind)){
                    if(document)add(options,hint("每次摘录选定版本的前 1200 字，原文可能包含隐私。请核对目标会话。移出资料后不再摘录。"));
                    option(options,R.drawable.ic_doc,"保存 Markdown 附件",d.attachment?"开启":"关闭",()->{d.attachment=!d.attachment;run();});
                    option(options,R.drawable.ic_target,"汇总范围",items.scopeName(d.scope),()->{
                        java.util.ArrayList<String> names=new java.util.ArrayList<>(),keys=new java.util.ArrayList<>();
                        names.add("全部工作");keys.add("");
                        for(Schedules.Scope option:items.scopes()){
                            names.add(option.label);keys.add(option.key);
                        }
                        new android.app.AlertDialog.Builder(a).setTitle("按目标、工作或资料选择").setItems(names.toArray(new String[0]),(dialog,index)->{
                            d.scope=keys.get(index);run();
                        }).show();
                    });
                }
            }
        };
        redraw.run();
        gap(p,10);add(p,small("点选各项可调整。汇总包含未结事项和本期已确认工作。逾期、待补充、执行中断或资料不可用视为异常。"));
        gap(p,12);add(p,action("保存定时任务",()->{
            d.name=name.getText().toString();
            if(d.delayMillis!=0)d.at=System.currentTimeMillis()+d.delayMillis;
            long id=items.save(old,d,chat,source);Schedules.cancel(a,id);Schedules.arm(a,items.get(id));
            a.closeSheet();a.nextCheck();
            if(chat!=0)a.thread(chat);else a.push("schedule",id);
            a.toast("已安排 · "+time(d.at));
        }));
    }
    private void pick(ScheduleRules.Draft d,Runnable show){
        LocalDateTime now=Instant.ofEpochMilli(d.at).atZone(ZoneId.systemDefault()).toLocalDateTime();
        DatePickerDialog date=new DatePickerDialog(a,(v,y,m,day)->new TimePickerDialog(a,(view,h,min)->{
            java.time.LocalDate when=java.time.LocalDate.of(y,m+1,day);
            if(d.repeat.equals("weekdays"))when=ScheduleRules.workday(when);
            d.delayMillis=0;d.at=when.atTime(h,min).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli();show.run();
        },now.getHour(),now.getMinute(),true).show(),now.getYear(),now.getMonthValue()-1,now.getDayOfMonth());
        date.getDatePicker().setMinDate(System.currentTimeMillis()-1000);date.show();
    }
    void detail(long id){
        Schedules.Rule r=items.get(id);top("定时任务详情",null);LinearLayout p=a.body;
        if(r==null){add(p,hint("该任务已经移除。"));return;}
        fit(p,tag(r.label(),teal,tealTint));gap(p,12);add(p,title(r.title));gap(p,10);
        add(p,small(time(r.at)+"  ·  "+policy(r.policy)+(r.attachment?"  ·  附 Markdown":"")));
        if(!r.scope.isEmpty()){gap(p,6);add(p,small("范围 · "+items.scopeName(r.scope)));}
        if(!r.policy.equals("silent"))add(p,link("打开会话 · "+db.chat(r.thread).name,()->a.thread(r.thread)));
        gap(p,8);
        add(p,soft("编辑时间与规则",()->edit(r,r.draft(),0,"")));
        if(!r.state.equals("done")){
            boolean on=r.state.equals("active");
            add(p,link(on?"暂停定时任务":"恢复定时任务",()->{
                if(!on&&r.at<=System.currentTimeMillis()){edit(r,r.draft(),0,"");return;}
                items.state(r,on?"paused":"active");Schedules.cancel(a,id);Schedules.arm(a,items.get(id));a.nextCheck();a.refresh();
            }));
        }
        List<Schedules.Run> runs=items.runs(id);
        section(p,"运行记录",runs.size());
        if(runs.isEmpty())add(p,small("尚未运行"));
        for(Schedules.Run run:runs){
            LinearLayout card=add(p,panel());add(card,small(time(run.at)+(run.sent?" · 已写入会话":" · 仅记录")));
            gap(card,9);add(card,text(RichText.render(run.body,this),15,ink,false)).setTextIsSelectable(true);
            if(run.doc>0)add(card,link("查看当次附件",()->a.read(run.doc)));
            gap(p,10);
        }
        add(p,link("删除定时任务",()->a.confirm("删除定时任务？","将停止后续执行并从列表移除，已发送的会话与附件仍会保留。","删除",()->{
            items.state(r,"deleted");Schedules.cancel(a,id);a.nextCheck();a.push("schedules",0);
        }))).setTextColor(danger);
    }
}
