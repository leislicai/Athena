package cn.athena.mobile;

import android.app.Activity;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.SystemClock;
import android.widget.EditText;
import java.util.List;

/** Exercises the real application widgets, jobs and native models, using only the checks UID. */
public final class InteractionChecks extends JourneyChecks {
    static final String FIELD="发消息，或输入「待办」";
    static final String REQUEST="请帮我整理本周的工作计划，明天下午3点开会。";
    @Override String suite(){return "INTERACTION";}
    @Override void exercise()throws Exception{
        recording();
        localChat();
        taskAndDelivery();
        settings();
        reminders();
        shareAndSearch();
        sourceCheck();
        reading();
        experiments();
        writing();
    }
    private void chooseAudio()throws Exception{chooseAudio(SampleAudioProvider.SAMPLE,true);}
    private void chooseAudio(android.net.Uri sample,boolean menu)throws Exception{
        IntentFilter filter=new IntentFilter(Intent.ACTION_OPEN_DOCUMENT);
        filter.addCategory(Intent.CATEGORY_OPENABLE);
        filter.addDataType("audio/*");
        ActivityMonitor picker=addMonitor(filter,new ActivityResult(Activity.RESULT_OK,new Intent().setData(sample)),true);
        try{
            if(menu)tap("添加资料或交办工作");
            tap("导入录音");
            await("选用测试包私有录音，未请求麦克风授权",4000,()->picker.getHits()==1);
        }finally{removeMonitor(picker);}
    }
    private void recording()throws Exception{
        tap("语音输入");expect("麦克风需要用户明确选择",()->has("使用麦克风输入")&&has("取消"));tap("取消");
        tap("添加资料或交办工作");tap("语音输入设置");tap("普通话");
        expect("普通话语言设置生效",()->LocalSpeech.language(app).equals("zh"));
        enter(FIELD,"前文空白末尾");
        ui(()->{((EditText)require(FIELD)).setSelection(2,4);return 0;});
        chooseAudio();
        await("真实转写替换选区，保留两侧文本且不自动发送",25000,
                ()->!app.voice.busy()&&app.db.chat(1).draft.startsWith("前文请帮我")&&app.db.chat(1).draft.endsWith("末尾")&&app.db.messages(1,5).isEmpty());
        enter(FIELD,"改动前");chooseAudio();enter(FIELD,"改动后");
        await("转写期间另有编辑时不覆盖",25000,()->has("追加到末尾")&&app.db.chat(1).draft.equals("改动后"));
        tap("追加到末尾");
        expect("追加转写",()->app.db.chat(1).draft.startsWith("改动后请帮我")&&!app.voice.busy());
        enter(FIELD,"保留这段");chooseAudio();tap("取消");
        expect("取消不发出，草稿不变",()->!app.voice.busy()&&app.db.chat(1).draft.equals("保留这段")&&app.db.messages(1,5).isEmpty());
        tap("打开助手快捷面板");expect("快捷面板与原对话共用草稿且能语音输入",()->has("语音输入")&&has("保留这段"));tap("关闭面板");
        enter(FIELD,"");chooseAudio();
        await("语音问题进入主聊草稿",25000,()->!app.voice.busy()&&app.db.chat(1).draft.contains("下午3点开会"));
    }
    private void ready(String title)throws Exception{
        await(title,180000,()->Assistant.active()==null&&app.activeConfirmation()==null);
        waitForIdleSync();SystemClock.sleep(120);waitForIdleSync();
    }
    private void localChat()throws Exception{
        tap("发送");ready("真实语音问题由本机 Qwen 回答");
        expect("问答落库",()->{
            List<Workspace.Line> lines=app.db.messages(1,4);
            return lines.size()==2&&lines.get(0).role.equals("user")&&lines.get(1).role.equals("assistant")
                &&lines.get(1).text.length()>0&&lines.get(1).elapsed>0&&app.db.chat(1).draft.isEmpty();
        });
        results.append("\n本机回答 · ").append(OfflineModel.MODEL).append("\n").append(ui(()->app.db.messages(1,1).get(0).text));
        String answer=ui(()->app.db.messages(1,1).get(0).text);
        expect("语音安排保留原时间并给出行动，不只复述请求",()->answer.contains("明天下午3点")&&answer.length()>54
                &&!answer.contains("按已知时间、建议行动")&&!answer.contains("请根据已知时间")&&answer.contains("会前"));
        tap("编辑后复制");
        expect("编辑副本时可核对原提问",()->has("当时的提问")&&has(REQUEST)&&has("编辑回复"));
        enter("编辑回复","一段尚未复制的文字");tap("关闭面板");
        expect("未提交的改写不影响原回复",()->app.db.messages(1,1).get(0).text.equals(answer));
        tap("存入资料");tap("保存并查看");
        expect("回复可保存为单独资料",()->app.route().page.equals("read")&&app.db.doc(app.route().id).body.equals(app.db.messages(1,1).get(0).text));
        back();
        enter(FIELD,"写一篇1500字的旅行计划");tap("发送");tap("停止生成");
        ready("对话能停止");
        expect("停止后标记可重试",()->app.db.messages(1,1).get(0).role.equals("stopped")&&has("重新生成"));
    }
    private long modelTime()throws Exception{
        return ui(()->app.db.scalar("SELECT elapsed FROM messages WHERE role='assistant' AND task_id IS NOT NULL ORDER BY id DESC LIMIT 1"));
    }
    private void taskAndDelivery()throws Exception{
        tap("转为工作");
        expect("语音文字随交办进入表单",()->((EditText)require("逐行写下要完成的事项")).getText().toString().contains("工作计划"));
        tap("加入待处理");long id=ui(()->app.route().id);
        tap("先制定计划");ready("真实工作规划完成");
        expect("规划没有自动执行",()->app.db.task(id).status.equals("plan_pending")&&app.db.task(id).delivery==0);
        String plan=ui(()->app.db.task(id).plan);results.append("\n计划 · "+modelTime()+" ms\n").append(plan);
        tap("确认计划并执行");ready("真实执行完成");
        Workspace.Task task=ui(()->app.db.task(id));
        if(task.delivery==0)results.append("\n未交付\n").append(ui(()->app.db.messages(1,1).get(0).analysis));
        expect("交付 v1 且待确认",()->app.db.task(id).version==1&&app.db.task(id).accepted==0&&app.db.unread());
        String body=ui(()->app.db.doc(task.delivery).body);results.append("\n交付正文 · "+modelTime()+" ms\n").append(body);
        long duration=modelTime();
        expect("记录模型生成时间",()->duration>0);
        expect("正文保留会议时间，不照抄计划或虚构项目、责任人和截止日期",()->!WritingReview.repeatsPlan(plan,body)
                &&body.contains("明天下午3点")&&body.length()>60&&!body.matches("(?s).*(项目[ ]?[A-Z]|张三|李四|完成时间[：:]\\s*20[0-9]{2}).*"));
        tap("查看并确认 v1");
        expect("打开正文后可修改",()->!app.db.unread()&&has("要求修改"));
        tap("要求修改");expect("工作修订也能语音输入",()->has("语音输入")&&has("导入录音"));
        chooseAudio(SampleAudioProvider.REVISION,false);
        await("工作修订转写结束",20000,()->!app.voice.busy()&&app.db.editor(Workspace.Editor.revision(task.delivery))!=null);
        String spoken=ui(()->((EditText)require("具体要改什么？")).getText().toString());
        results.append("\n转写意见 · ").append(spoken);
        expect("修改语音进入独立草稿，未自动提交",()->spoken.contains("会后跟进清单")&&spoken.contains("保留会议时间")
                &&app.db.task(id).version==1&&Assistant.active()==null);
        tap("让助手修改并生成新版");
        ready("本机模型修订工作");
        if(ui(()->app.db.task(id).version)!=2){
            Workspace.Line failed=ui(()->app.db.messages(1,1).get(0));
            results.append("\n修订未完成 · ").append(failed.analysis).append("\n").append(failed.text);
        }
        expect("新版与初稿独立",()->app.db.task(id).version==2&&app.db.doc(task.delivery).body.equals(body)&&app.db.unread());
        String revision=ui(()->app.db.doc(app.db.task(id).delivery).body);
        results.append("\n修订正文 · "+modelTime()+" ms\n").append(revision);
        expect("追加模式原样保留 v1 与时间，再写会后跟进",()->revision.startsWith(body+"\n\n")
                &&revision.substring(body.length()).length()>15&&revision.contains("会后")
                &&!revision.matches("(?s).*(张三|项目 ?[AB]).*"));
        String addition=revision.substring(body.length());
        expect("新增清单包含多项建议，不编造已办事项或新时间",()->addition.contains("**会后跟进清单**")
                &&addition.split("\\n- \\[ \\] ").length>=3&&!addition.matches("(?s).*(已确认|已完成|已发出|已发送|日期待确认|\\d+月\\d+日|\\d+[：:]\\d{2}|请根据实际).*"));
        tap("查看并确认 v2");
        expect("阅读 v2 清掉圆点",()->!app.db.unread());
        long newFile=ui(()->app.db.task(id).delivery);
        String marker="checked."+newFile+".0";
        ui(()->{
            android.widget.CheckBox first=app.body.findViewWithTag(marker);
            if(first==null||first.isChecked()||!first.isEnabled())throw new AssertionError("未找到可操作的首条进度框");
            // CompoundButton toggles before delegating the return value to its optional click listener.
            first.performClick();
            return null;
        });
        expect("追加的行动可以勾选",()->{
            android.widget.CheckBox first=app.body.findViewWithTag(marker);
            return first!=null&&first.isChecked()&&app.local.getBoolean(marker,false);
        });
        ui(()->{app.refresh();return null;});
        expect("勾选仅记在本机，不改原件和验收状态",()->{
            android.widget.CheckBox first=app.body.findViewWithTag(marker);
            return first!=null&&first.isChecked()&&app.db.doc(newFile).body.equals(revision)&&app.db.task(id).accepted==0;
        });
        tap("确认此版本");tap("确认 v2");
        expect("确认指向本次提交的 v2",()->app.db.task(id).accepted==app.db.task(id).delivery&&app.db.pending()==0);
        ui(()->{app.thread(1);return null;});
    }
    private void settings()throws Exception{
        tap("我的");tap("个人记忆");tap("新增记忆");enter("希望助手记住什么？","总是先给一条简短结论");tap("保存记忆");
        expect("手动保存记忆",()->has("总是先给一条简短结论")&&app.personal.instructions().contains("结论"));
        tap("停用");expect("单条停用",()->app.personal.instructions().isEmpty());back();
        tap("模型与连接");tap("添加模型连接");
        expect("本机和两种在线协议入口",()->has("DeepSeek")&&has("自定义 OpenAI 兼容服务")&&has("Anthropic 兼容服务"));
        tap("关闭面板");back();
        tap("Athena 实验室");tap("自定义模式");tap("允许并行分析");
        expect("实验室开关与智能模式分开保存",()->app.local.getBoolean("team",false)&&ModelPages.mode(app).equals("自定义模式"));
        tap("智能协作");back();
        tap("长期目标");tap("新建目标");enter("例如 推进新产品试点","季度工作安排");tap("保存目标");
        tap("关联已有工作");tap("请帮我整理本周的工作计划*");
        expect("目标页查看关联工作与已确认成果",()->has("已确认成果")&&has("确认目标达成"));
        tap("确认目标达成");tap("确认达成");expect("目标单独验收",()->has("重新推进目标"));
        ui(()->{app.thread(1);return null;});
    }
    private void reminders()throws Exception{
        enter(FIELD,"3 秒后提醒我打卡");tap("发送");
        expect("从对话识别时间，先确认再创建",()->has("保存定时任务")&&app.schedules.items.list().isEmpty());
        tap("保存定时任务");
        expect("定时任务写入原会话",()->has("查看定时任务"));
        await("在应用前台到时触发一次，保留正文",8500,()->has("打卡")&&app.schedules.items.runs(1).size()==1);
        tap("查看定时任务");
        expect("运行记录显示已发送",()->has("运行记录")&&has("打卡")&&app.schedules.items.get(1).state.equals("done"));back();
    }
    private void sourceCheck()throws Exception{
        long first=ui(()->{
            long id=app.db.importText("会议纪要.md","三点开会");app.db.copy(id,"已改到下午四点");
            return id;
        });
        enter(FIELD,"请根据会议纪要.md告知开会时间");tap("发送");
        expect("提到文件名先选择版本",()->has("使用哪份资料？")&&has("会议纪要.md · v1")&&has("会议纪要.md · v2"));
        tap("会议纪要.md · v1");
        expect("带回固定草稿，无自动请求",()->app.db.chat(1).ref==first&&Assistant.active()==null);
        String prompt=ui(()->Assistant.preview(Assistant.context(app,1,first,"会议时间？",Long.MAX_VALUE,false,false,false)));
        expect("模型收到所选版本而非最新副本",()->prompt.contains("三点开会")&&!prompt.contains("已改到下午四点"));
        enter(FIELD,"每天18点摘录这份资料，仅记录");tap("发送");
        expect("带入的固定版本可直接设定定时摘录",()->has("资料 · 会议纪要.md · v1")&&has("固定版本资料摘录")&&has("仅记录"));
        tap("关闭面板");tap("移除引用");
        enter(FIELD,"每天18点汇总《未导入的文件.md》");tap("发送");
        expect("找不到指定对象时不会扩大为全部工作",()->has("选择定时汇总范围")&&!has("保存定时任务"));
        tap("关闭面板");
        enter(FIELD,"每天18点摘录《会议纪要.md》，仅记录");tap("发送");
        expect("定时任务遇到多个版本时先选择",()->has("选择定时汇总范围")&&has("资料 · 会议纪要.md · v1*")&&has("资料 · 会议纪要.md · v2*"));
        tap("资料 · 会议纪要.md · v1*");
        expect("确认前只显示所选版本",()->has("资料 · 会议纪要.md · v1")&&has("固定版本资料摘录")&&!has("资料 · 会议纪要.md · v2*"));
        tap("保存定时任务");
        expect("按所选 ID 保存且不发到主聊",()->app.schedules.items.get(2).scope.equals("doc:"+first)&&app.schedules.items.get(2).policy.equals("silent"));
        enter(FIELD,"");
        tap("打开助手快捷面板");enter("输入或说出想法","这条草稿从面板回来");tap("关闭面板");
        expect("关闭快捷面板后原输入框立即恢复改动",()->has("这条草稿从面板回来"));
    }
    private void reading()throws Exception{
        long id=ui(()->{
            long doc=app.db.importText("周会资料.md","报销金额 999 元。下午三点开会。材料有三份。");
            app.read(doc);return doc;
        });
        tap("边读边问");
        expect("固定版本阅读页提供语音提问",()->has("对这份资料提问")&&has("语音输入"));
        ui(()->{
            android.widget.TextView text=(android.widget.TextView)require("报销金额 999 元。下午三点开会。材料有三份。");
            int begin=text.getText().toString().indexOf("下午");
            android.text.Selection.setSelection((android.text.Spannable)text.getText(),begin,begin+"下午三点开会。".length());return null;
        });
        tap("引用选段");
        expect("只选择段落",()->has("清除选段")&&app.route().query.equals("下午三点开会。"));
        enter("对这份资料提问","会议几点？");tap("发送问题");ready("用指定段落在阅读中提问");
        List<Workspace.Line> qa=ui(()->app.db.questions(1,id));
        expect("只使用所选段落，不串原对话草稿",()->qa.size()==2&&qa.get(0).text.contains("下午三点")
                &&!qa.get(0).text.contains("999")&&qa.get(1).role.equals("assistant")&&app.db.chat(1).draft.equals("这条草稿从面板回来"));
        results.append("\n选段回答\n").append(qa.get(1).text);
        tap("清除选段");enter("对这份资料提问","下一条问题");back();tap("边读边问");
        expect("未发送的阅读问题单独恢复",()->has("下一条问题")&&app.route().query.isEmpty());back();back();
    }
    private void experiments()throws Exception{
        tap("我的");tap("Athena 实验室");tap("新开对照旁聊");
        enter(FIELD,"只回答一个数字，七加八等于多少？");tap("发送");ready("两次独立本机推理");
        expect("对照记录包含两份结果、耗时及本机生成用量",()->{
            Workspace.Line m=app.db.messages(app.route().id,1).get(0);
            return m.analysis.contains("原生模式")&&m.analysis.contains("智能协作")&&m.analysis.contains(" ms")&&m.tokens>0;
        });
        tap("查看对照与协作记录");expect("可打开本轮记录",()->has("本轮记录"));tap("关闭面板");
        tap("我的");tap("Athena 实验室");tap("自定义模式");back();back();
        tap("切换对话");tap("新建旁聊");enter("对话名称","复核材料");tap("创建旁聊");
        enter(FIELD,"出发前有哪些事要核对？给两条简短建议。");
        tap("添加资料或交办工作");tap("多角度分析当前草稿");ready("本机依次给出两份独立分析并汇总");
        expect("协作记录包括行动、风险及汇总",()->{
            Workspace.Line m=app.db.messages(app.route().id,1).get(0);
            return m.analysis.contains("行动方案")&&m.analysis.contains("风险复核")&&m.analysis.contains("主助手汇总")&&m.tokens>0;
        });
        enter(FIELD,"暂时不发的草稿");tap("汇总到主聊");tap("让助手先写摘要");ready("真实助手起草旁聊摘要");
        expect("模型只拟稿且保留原草稿",()->has("核对并汇总到主聊")&&app.db.chat(app.route().id).draft.equals("暂时不发的草稿"));
        tap("核对并汇总到主聊");tap("发到主聊");
        expect("人工确认后投递，主聊仍保留自己的草稿",()->app.route().id==1&&app.db.chat(1).draft.equals("这条草稿从面板回来")
                &&app.db.messages(1,1).get(0).text.startsWith("来自「复核材料」"));
    }
    private void writing()throws Exception{
        ui(()->{app.thread(app.db.newChat("试营业"));return null;});
        String request="请帮我新建一项工作，下周三上午十点开会，讨论新品试营业。给我做开会准备清单，重点讨论客流和排班。";
        int before=ui(()->app.db.tasks().size());
        enter(FIELD,request);tap("发送");
        expect("口语交办只打开表单",()->has("加入待处理")&&app.db.tasks().size()==before);
        tap("加入待处理");long id=ui(()->app.route().id);
        tap("直接执行");ready("生成另一份有具体议题的清单");
        String document=ui(()->app.db.doc(app.db.task(id).delivery).body);
        results.append("\n第二份委托 · 试营业\n").append(document);
        expect("不同会议使用不同时间和议题",()->document.contains("下周三上午十点")&&document.matches("(?s).*(客流|排班).*")
                &&!document.contains("明天下午3点")&&!document.contains("张三"));
        long chat=ui(()->{long c=app.db.newChat("投递前核对");app.thread(c);return c;});
        long source=ui(()->{
            long d=app.db.importText("日程.md","请门店同事周五上午9点到二楼会议室开会，复盘试营业客流。");
            app.db.copy(d,"周六改期，地点改为一楼");
            app.db.draft(chat,"据此写一封简短的会议邀请邮件。只给我邮件正文，不要发出。",d);
            app.refresh();return d;
        });
        tap("发送");ready("引用固定版本写邮件");
        String mail=ui(()->app.db.messages(chat,1).get(0).text);
        results.append("\n据 v1 拟邀请邮件\n").append(mail);
        expect("邀请信包含原版时间、地点与议题，不串入新版",()->mail.contains("周五")&&mail.matches("(?s).*(?:9|九)(?:点|:00|：00).*")
                &&mail.contains("二楼")&&mail.contains("客流")&&!mail.contains("周六")&&!mail.contains("一楼"));
        expect("写成可使用的邮件，不能照抄原文",()->mail.contains("\n")&&mail.matches("(?s).*(?:好|亲爱|尊敬|同事|各位).*")
                &&mail.matches("(?s).*(?:谢|敬礼|期待|致意|祝).*")&&!mail.equals(app.db.doc(source).body));
        tap("编辑后复制");enter("在原文中查找","二楼");
        expect("改写面板只检索原先引用版本",()->has("日程.md · v1 · 引用版本")&&has(app.db.doc(source).body)&&!has("周六改期，地点改为一楼"));
        tap("关闭面板");
    }
    private void shareAndSearch()throws Exception{
        tap("切换对话");tap("新建旁聊");enter("对话名称","纯合成旁聊");tap("创建旁聊");
        expect("旁聊有独立语音入口",()->app.route().id!=1&&has("语音输入"));
        enter(FIELD,"整理：核对会场；准备投影设备");tap("发送");
        tap("汇总到主聊");enter("本次进展和下一步","下一步核对投影设备");tap("发到主聊");
        expect("只回传手动核对的摘要",()->app.route().id==1&&app.db.messages(1,1).get(0).text.endsWith("核对投影设备"));
        String prompt=ui(()->Assistant.preview(Assistant.context(app,1,0,"下一步呢？",Long.MAX_VALUE,false,false,false)));
        expect("主聊可追问旁聊进展且不带旁聊原文",()->prompt.contains("下一步核对投影设备")&&!prompt.contains("核对会场"));
        tap("全局搜索");expect("可达全局检索",()->app.route().page.equals("search"));
        enter("对话、工作、目标、资料","投影设备");
        expect("既能找原话又能找核对过的摘要",()->has("匹配消息")&&has("纯合成旁聊"));
        back();
    }
}
