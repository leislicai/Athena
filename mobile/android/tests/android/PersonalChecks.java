package cn.athena.mobile;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.database.sqlite.SQLiteDatabase;
import android.graphics.Bitmap;
import android.graphics.pdf.PdfRenderer;
import android.os.Bundle;
import android.util.Log;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CancellationException;

/** Self-instrumentation only. No permissions, network, user files or device interactions. */
public final class PersonalChecks extends Instrumentation {
    private final StringBuilder log=new StringBuilder();
    private int count;
    private Workspace w;
    private Personal p;
    private Context ctx;
    private void check(String title,boolean valid){
        if(!valid)throw new AssertionError(title);
        log.append("\nPASS ").append(++count).append("  ").append(title);
    }
    private void refused(String title,Runnable work){
        try{work.run();}catch(IllegalArgumentException expected){check(title,true);return;}
        throw new AssertionError(title);
    }
    @Override public void onCreate(Bundle b){super.onCreate(b);start();}
    @Override public void onStart(){
        int result=Activity.RESULT_CANCELED;
        ctx=getTargetContext();
        String name="personal-checks-"+UUID.randomUUID()+".db";
        try{
            check("独立合成数据包","cn.athena.mobile.checks".equals(ctx.getPackageName()));
            upgrade(name);workflow();conversation();schedule();files();connections();
            check("关系完整",w.scalar("SELECT count(*) FROM pragma_foreign_key_check")==0);
            log.append("\nPERSONAL_OK ").append(count).append('\n');
            result=Activity.RESULT_OK;
        }catch(Throwable error){log.append("\nPERSONAL_FAILED ").append(Log.getStackTraceString(error));}
        finally{
            if(w!=null){w.close();ctx.deleteDatabase(name);}
            Bundle b=new Bundle();b.putString("stream",log.toString());finish(result,b);
        }
    }
    private void upgrade(String name){
        try(SQLiteDatabase old=ctx.openOrCreateDatabase(name,0,null)){
            Workspace.createBase(old);
            old.execSQL("UPDATE threads SET draft='上次没发完',draft_doc=1 WHERE id=1");
            old.execSQL("INSERT INTO tasks VALUES(1,1,'旧工作','材料','confirmed','',3,1,1,0,123,'key',NULL)");
            old.execSQL("INSERT INTO documents VALUES(1,'key',1,1,'旧工作','旧正文','delivery',1,'',123)");
            old.execSQL("INSERT INTO messages VALUES(1,1,'user','旧问题',NULL,NULL,123)");
            old.execSQL("INSERT INTO editor_drafts VALUES('preserved','旧标题','旧草稿')");
            old.setVersion(2);
        }
        w=new Workspace(ctx,name);p=new Personal(w);
        check("迁移 v2 至 v3 后保留确认的交付",w.db().getVersion()==3&&w.task(1).accepted==1&&w.doc(1).body.equals("旧正文"));
        check("旧主聊、草稿、引用和编辑器未被覆盖",w.chat(1).draft.equals("上次没发完")&&w.chat(1).ref==1
                &&w.messages(1,1).get(0).text.equals("旧问题")&&w.editor("preserved").body.equals("旧草稿"));
        check("迁移后没有预填个人数据",p.goals().isEmpty()&&p.memories().isEmpty()&&new Schedules(w).list().isEmpty());
    }
    private void workflow(){
        String steps="一、整理团队回访计划。二、确认后续需要准备的材料并写出时间。三、核对最终提交版本。";
        check("拦住重复计划，即使标点不同",WritingReview.repeatsPlan(steps,"- "+steps.replace("。","\n- "))&&!WritingReview.repeatsPlan(steps,"邮件正文\n约在下周一上午十点沟通，请参会人确认。"));
        long id=w.create("发布清单","核对日程",1,1,false,false);
        long goal=p.saveGoal(0,"本季度安排","提高可追溯性");
        p.link(id,goal);p.pin("tasks",id,true);
        check("工作关联和置顶",w.task(id).goal==goal&&p.linked(goal).get(0).pinned);
        Workspace.Task job=p.start(w.task(id),"plan","");
        check("规划中不占待处理数",job.status.equals("planning")&&w.pending()==0);
        p.complete(job,"先核对时间，再落实负责人");
        Workspace.Task plan=w.task(id);
        check("计划生成后等候确认",plan.status.equals("plan_pending")&&plan.delivery==0&&w.pending()==1);
        refused("旧规划不能重复完成",()->p.complete(job,"重复"));
        p.addRequirements(plan,"确认地点");
        check("补充要求退回待开始",w.task(id).plan.isEmpty()&&w.task(id).extra.contains("地点"));
        refused("过期计划不能执行",()->p.start(plan,"execute",""));
        p.savePlan(w.task(id),"1. 核对时间\n2. 核对地点");
        Workspace.Task run=p.start(w.task(id),"execute","");
        long mid=p.beginReply(1,id,"本机",0);
        p.fragment(mid,"未完成的段落");
        check("已确认计划开始执行",run.status.equals("running")&&w.pending()==0);
        p.recover();
        check("进程重启后中断工作保留文字",w.task(id).status.equals("interrupted")&&p.line(mid).text.contains("段落")&&p.line(mid).role.equals("interrupted"));
        refused("过期运行结果丢弃",()->p.complete(run,"过期结果"));
        Workspace.Task again=p.start(w.task(id),"execute","");
        p.stop(again,true);
        check("用户暂停和中断分开",w.task(id).status.equals("paused"));
        p.restore(w.task(id));
        check("结束尝试退回原计划",w.task(id).status.equals("plan_pending")&&w.task(id).plan.contains("地点"));
        long file=p.complete(p.start(w.task(id),"execute",""),"# 第一版\n待核实地点");
        check("第一版未验收、未读",w.task(id).version==1&&w.unread()&&w.task(id).accepted==0);
        refused("未阅读不能改稿",()->p.start(w.task(id),"revision","补充地点"));
        w.read(file);
        Workspace.Task editing=p.start(w.task(id),"revision","补充地点");
        p.stop(editing,true);p.restore(w.task(id));
        check("取消修改仍可确认原版",w.task(id).status.equals(Rules.REVIEW)&&w.doc(file).seen&&w.task(id).delivery==file);
        long next=p.complete(p.start(w.task(id),"revision","补充地点"),"第二版\n地点待定");
        check("新版保留前版、原因、未读状态",w.doc(next).version==2&&w.doc(next).note.contains("地点")&&w.unread()&&w.doc(file).body.contains("第一版"));
        refused("历史版本不能验收",()->w.decide(id,w.task(id).rev,file));
        w.read(next);w.decide(id,w.task(id).rev,next);
        check("确认工作不自动达成目标",w.task(id).accepted==next&&!p.goal(goal).done);
        p.achieved(goal,true);p.saveGoal(goal,"新名称","保留原文");
        check("目标达成和改名由用户决定",p.goal(goal).done&&w.task(id).goalName.equals("新名称"));
        long other=w.create("单独工作","请做一份清单",1,0,false,false);
        p.addRequirements(w.task(other),"请标明时间");
        check("无模型清单也保留补充要求",w.doc(w.generate(other,w.task(other).rev,"")).body.contains("请标明时间"));
        Workspace.Task old=w.task(other);
        w.cancel(other,old.rev);
        check("取消不验收、不动已确认版本",w.task(other).accepted==0&&w.doc(next).version==2&&!w.unread());
        check("智能汇总仅读取真实非取消工作",!WorkBrief.facts(w,0,goal,false).contains("单独工作")&&WorkBrief.facts(w,0,goal,false).contains("发布清单"));
    }
    private void conversation(){
        long side=w.newChat("空间甲");
        p.renameChat(side,"个人旁聊");p.pin("threads",side,true);
        check("旁聊可置顶重命名",w.chat(side).pinned&&w.chat(side).name.equals("个人旁聊"));
        long doc=w.importText("纪要.md","旁聊资料");
        long q=w.message(side,"user","只在旁聊中说的原话",0,doc);
        long answer=p.beginReply(side,0,"本机 Qwen3",q);
        p.endReply(answer,"assistant","独立回复","额外记录",981,45);
        check("来源、耗时和用量",p.origin(answer)==q&&p.line(answer).elapsed==981&&p.line(answer).tokens==45);
        refused("不能把主聊专属的版本汇总出去",()->p.share(side,"错误",1));
        p.share(side,"核对后发给主聊的文字",doc);
        Workspace.Line summary=w.messages(1,1).get(0);
        check("主聊只收所选内容和固定版本",summary.doc==doc&&summary.text.contains("个人旁聊")&&!summary.text.contains("原话"));
        long doc2=w.copy(doc,"第二版旁聊资料");
        w.message(side,"user","引用第二版",0,doc2);
        p.share(side,"两个版本都要读",java.util.Arrays.asList(doc,doc2),false);
        check("多份资料固定版本、一并投递",w.messages(1,2).get(0).doc==doc&&w.messages(1,2).get(1).doc==doc2);
        refused("重复的附件不投递",()->p.share(side,"同一份",java.util.Arrays.asList(doc,doc),false));
        refused("不能跨会话删原问题",()->p.removeMessage(q,1));
        p.removeMessage(q,side);
        check("删除问题后旁聊回复不再错误重试",p.origin(answer)==0&&p.line(answer).text.equals("独立回复"));
        long item=p.saveMemory(0,"请以表格回复");
        check("启用的记忆可作为提示",p.instructions().contains("表格"));
        p.enableMemory(item,false);
        check("停用记忆不再带入",p.instructions().isEmpty());
        p.saveMemory(item,"请用简体中文回复");p.enableMemory(item,true);
        check("编辑记忆",p.instructions().contains("简体"));
        p.forget(item);check("可单条遗忘",p.memories().isEmpty()&&p.instructions().isEmpty());
    }
    private void schedule(){
        long now=System.currentTimeMillis(),at=now+90000;
        Schedules s=new Schedules(w);
        long side=w.newChat("日程表");
        ScheduleRules.Draft d=new ScheduleRules.Draft(at,side);d.name="Review Project A";
        w.draft(side,"90 秒后提醒我 Review Project A",0);
        long rule=s.save(null,d,side,w.chat(side).draft);
        Schedules.Rule r=s.get(rule);
        check("保存定时任务后清空原会话草稿，记录关联规则",w.chat(side).draft.isEmpty()&&p.origin(w.messages(side,1).get(0).id)==rule);
        check("提前和过期回调不执行",s.fire(rule,r.revision,at-1)==null&&s.fire(rule,r.revision+1,at)==null);
        Schedules.Run run=s.fire(rule,r.revision,at);
        check("一次性原文提醒只执行一次",run.sent&&run.body.equals(d.name)&&s.fire(rule,r.revision,at)==null&&s.runs(rule).size()==1&&s.get(rule).state.equals("done"));
        check("定时正文可继续追问",p.history(side,Long.MAX_VALUE).get(0).text.equals(d.name));
        long goal=p.saveGoal(0,"同名","A");
        long task=w.create("选定任务","文字",1,0,false,false);
        p.link(task,goal);
        w.create("同名","不会被选中",1,0,false,false);
        d.kind="report";d.repeat="daily";d.attachment=true;d.scope="goal:"+goal;d.name="日报";d.policy="exception";
        check("目标和工作同名不可直接选定",s.matches("每天下午4点汇总「同名」").size()==2);
        check("只匹配指定的对象",s.matches("明天10点汇总选定任务").size()==1
                &&s.matches("明天10点汇总选定任务").get(0).key.equals("task:"+task));
        long report=s.save(null,d,0,"");
        p.saveGoal(goal,"目标改名","A");
        Schedules.Rule daily=s.get(report);
        Schedules.Run first=s.fire(report,daily.revision,at+2);
        check("只按目标 ID 汇总，重名不串读",first.body.contains("选定任务")&&!first.body.contains("同名")&&s.scopeName(d.scope).contains("改名"));
        check("无异常只落记录、附件与正文一致",!first.sent&&first.doc>0&&w.doc(first.doc).body.equals(first.body));
        check("每日规则向前推进",s.get(report).at>at&&s.get(report).revision>daily.revision);
        Workspace.Task running=p.start(w.task(task),"plan","");
        p.stop(running,false);
        Schedules.Rule next=s.get(report);
        Schedules.Run second=s.fire(report,next.revision,next.at);
        check("中断触发异常通知，重新读取实际进度",second.sent&&second.body.contains("待恢复")&&w.messages(side,1).get(0).doc==second.doc);
        d.policy="silent";d.scope="task:"+task;
        long silent=s.save(null,d,0,"");
        check("仅记录在有异常时也不发送",!s.fire(silent,s.get(silent).revision,at).sent);
        Schedules.Rule current=s.get(report);s.state(current,"paused");
        check("暂停后不再触发",s.fire(report,current.revision,current.at)==null);
        refused("过期规则不能覆盖",()->s.save(current,d,0,""));
        s.state(s.get(report),"deleted");
        check("删除规则保留已发附件",s.get(report)==null&&w.doc(second.doc).body.equals(second.body));
        long fixed=w.importText("巡店记录.md","一楼现场记录。");
        w.copy(fixed,"二楼的其他资料。");
        check("多个版本必须选定",s.matches("每天18点摘录《巡店记录.md》").size()==2);
        d.name="巡店摘录";d.scope="doc:"+fixed;d.policy="always";
        long quote=s.save(null,d,0,"");
        Schedules.Run excerpt=s.fire(quote,s.get(quote).revision,at);
        check("定时摘录仅读取固定资料版本",excerpt.body.contains("一楼现场记录。")&&excerpt.body.contains("巡店记录.md · v1")
                &&!excerpt.body.contains("二楼")&&!excerpt.body.contains("选定任务")&&excerpt.doc>0&&excerpt.sent);
        w.db().execSQL("UPDATE documents SET hidden=1 WHERE id=?",new Object[]{fixed});
        refused("已移出资料不能新建摘录",()->s.save(null,d,0,""));
        Schedules.Rule later=s.get(quote);Schedules.Run removed=s.fire(quote,later.revision,later.at);
        check("资料移出后不泄露内容或回退到其他版本",removed.body.contains("未摘录")&&!removed.body.contains("一楼")&&!removed.body.contains("二楼"));
        w.db().execSQL("UPDATE documents SET hidden=0 WHERE id=?",new Object[]{fixed});
        Schedules.Rule again=s.get(quote);
        check("恢复资料仍然读取指定版",s.fire(quote,again.revision,again.at).body.contains("一楼现场记录。"));
    }
    private static ByteArrayInputStream data(String text){return new ByteArrayInputStream(text.getBytes(StandardCharsets.UTF_8));}
    private void files()throws Exception{
        long fallback=PortableFiles.store(ctx,w,"无正文.docx",OfficeFiles.mime("docx"),data("original sample"));
        Workspace.Doc file=w.doc(fallback);
        ByteArrayOutputStream kept=new ByteArrayOutputStream();
        PortableFiles.export(ctx,file,"original",kept);
        check("无法提取 Office 时仍保留原件且禁止模型引用",file.format.equals("unreadable")&&!Assistant.canRead(file)
                &&"original sample".equals(kept.toString("UTF-8")));
        boolean refused=false;
        try{PortableFiles.export(ctx,file,"txt",new ByteArrayOutputStream());}catch(java.io.IOException ok){refused=true;}
        check("不可用的文字层不导出占位内容",refused);
        long id=w.importText("测试文档.md","# 会后纪要\n下周复核\nAlpha & Beta");
        for(String fmt:new String[]{"docx","xlsx","pptx","pdf","png"}){
            ByteArrayOutputStream out=new ByteArrayOutputStream();
            PortableFiles.export(ctx,w.doc(id),fmt,out);
            long copy=PortableFiles.store(ctx,w,"导入."+fmt,OfficeFiles.mime(fmt),new ByteArrayInputStream(out.toByteArray()));
            Workspace.Doc doc=w.doc(copy);
            ByteArrayOutputStream original=new ByteArrayOutputStream();
            PortableFiles.export(ctx,doc,"original",original);
            check(fmt+" 生成、私有副本与原件导出逐字节一致",out.size()>300&&Arrays.equals(out.toByteArray(),original.toByteArray()));
            if(OfficeFiles.office(fmt))check(fmt+" Android 回读",doc.body.contains("下周复核"));
            if(fmt.equals("pdf")){
                try(PdfRenderer reader=PortableFiles.pdf(PortableFiles.checked(ctx,doc))){
                    Bitmap preview=PortableFiles.renderPage(reader,0);
                    check("PDF 首屏真实渲染",preview.getWidth()>300);preview.recycle();
                }
            }
            if(fmt.equals("png")){
                Bitmap preview=PortableFiles.image(PortableFiles.checked(ctx,doc));
                check("PNG 解码",preview.getWidth()>300);preview.recycle();
            }
        }
    }
    private void connections()throws Exception{
        Models m=new Models(ctx);m.prefs.edit().clear().commit();
        check("默认本机，无凭据",!m.current().online()&&m.list().size()==1);
        String key="test-only-0123456789-synthetic";
        String url="https://model.example.invalid/v1";
        Models.Route r=m.save(null,"检查","sample",url+"/chat/completions",Models.OPENAI,key);
        check("规范化模型地址、AndroidKeyStore 加密和掩码",r.base.equals(url)&&m.secret(r).equals(key)
                &&!m.prefs.getAll().toString().contains(key)&&!r.mask.equals(key));
        refused("拒绝明文地址",()->Models.address("http://example.invalid",Models.OPENAI));
        refused("拒绝带密码或参数的地址",()->Models.address("https://user:pw@example.invalid/v1?token=ignored",Models.OPENAI));
        refused("修改服务地址不得沿用旧密钥",()->m.save(r,"检查","sample",url+"-other",Models.OPENAI,""));
        Models.Route changed=m.save(r,"名称","model-2",url,Models.OPENAI,"");m.select(changed);
        check("同地址编辑保留密钥",m.current().model.equals("model-2")&&m.secret(changed).equals(key));
        m.remove(changed);
        check("移除当前连接删除密文且回到本机",!m.current().online()&&!m.prefs.contains("key."+r.id));
        List<String[]> q=Arrays.asList(new String[]{"system","系统"},new String[]{"user","问题"});
        Models.Route a=new Models.Route("x","模型","sample",url,Models.ANTHROPIC,"","");
        check("两种协议下的角色映射",OnlineModel.request(r,q,20).getJSONArray("messages").length()==2&&OnlineModel.request(a,q,20).getString("system").equals("系统"));
        String open="data: {\"choices\":[{\"delta\":{\"content\":\"你好\"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"！\"},\"finish_reason\":\"stop\"}],\"usage\":{\"total_tokens\":10}}\n\ndata: [DONE]\n\n";
        OnlineModel ai=new OnlineModel();
        String answer=ai.parse(data(open),false,()->false,x->{});
        check("OpenAI 兼容流和用量",answer.equals("你好！")&&ai.tokens==10);
        String anth="data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"确认\"}}\n\ndata: {\"type\":\"message_stop\"}\n";
        check("Anthropic 兼容流",new OnlineModel().parse(data(anth),false,()->false,x->{}).equals("确认"));
        String plain="{\"choices\":[{\"message\":{\"content\":\"回执\"},\"finish_reason\":\"stop\"}]}";
        check("JSON 兼容响应",new OnlineModel().parse(data(plain),true,()->false,x->{}).equals("回执"));
        try{
            new OnlineModel().parse(data(open.substring(0,open.indexOf("\n\n")+2)),false,()->false,x->{});
            throw new AssertionError("Unexpected stream completion");
        }catch(OnlineModel.Failure expected){check("断流不冒充完整回复",true);}
        try{ai.parse(data(open),false,()->true,x->{});throw new AssertionError("未停止");}
        catch(CancellationException expected){check("在线解析可取消",true);}
    }
}
