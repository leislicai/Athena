package cn.athena.mobile;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/** Deterministic desktop checks; no Android runtime, network, accounts or real documents. */
public final class PersonalTest {
    private static int count;
    private static final ZoneId ZONE=ZoneId.of("Asia/Shanghai");
    private static final long NOW=LocalDateTime.of(2026,12,25,17,10).atZone(ZONE).toInstant().toEpochMilli();
    private static void check(String what,boolean ok){
        if(!ok)throw new AssertionError(what);
        System.out.println("PASS "+(++count)+"  "+what);
    }
    private static String date(long at){return Instant.ofEpochMilli(at).atZone(ZONE).toLocalDateTime().toString();}
    private static ScheduleRules.Draft parse(String text){return ScheduleRules.parse(text,NOW,8,ZONE);}
    private static void timing(){
        ScheduleRules.Draft d=parse("30 秒后提醒我打卡");
        check("相对时间和原会话",d.at==NOW+30000&&d.name.equals("打卡")&&d.thread==8);
        check("英文提醒内的空格原样保留",parse("请在 10 分钟后提醒我：Check  Project A").name.equals("Check  Project A"));
        check("保留相对计时，支持语音中文数字",parse("三十秒后提醒我开会").delayMillis==30000&&parse("十分钟后提醒我取件").delayMillis==600000);
        check("口述明天下午三点半",date(parse("明天下午三点半提醒我开会。").at).equals("2026-12-26T15:30"));
        check("口述工作日上午九点零五分",date(parse("工作日上午九点零五分提醒我出发").at).equals("2026-12-28T09:05"));
        check("跨天半点",date(parse("明天下午 3 点半提醒我核对工作").at).equals("2026-12-26T15:30"));
        check("过期时刻不偷偷移至明天",parse("今天 10:10 提醒我开会")==null);
        check("不把提醒里的日报当成生成报告",parse("明天 8:10 提醒我 check 日报").name.equals("check 日报"));
        check("日期无效时拒绝",parse("明天 25:10 提醒我核对")==null&&parse("明天 5:66 提醒我不要错过")==null);
        check("口语前缀与半小时",parse("请帮我在半小时后提醒我，回电话").delayMillis==1800000
                &&parse("请帮我在半小时后提醒我，回电话").name.equals("回电话")&&parse("半天后提醒我打卡")==null);
        check("指定下周不会落在本周",date(parse("下周六下午三点，帮我提醒一下我核对行程").at).equals("2027-01-02T15:00"));
        check("指定本周过期日时不自动顺延",parse("本周一上午9点提醒我开会")==null
                &&date(parse("周五上午九点提醒我开会").at).equals("2027-01-01T09:00"));
        check("语音保留提醒正文空格",parse("请在下星期一上午九点给我提醒：Check  Team").name.equals("Check  Team"));
        check("非命令不创建",parse("这是我明天的计划")==null&&parse("0 秒后提醒我打卡")==null);
        d=parse("每天 18 点整理今天的工作，生成日报发到主聊，附 Markdown 文件");
        check("仅要求 Markdown 附件无需指定范围",!ScheduleRules.namedScope("每天 18 点整理今天的工作，生成日报发到主聊，附 Markdown 文件"));
        check("有效的口语提醒和时刻归入确定日期",parse("请帮我在明天上午9点提醒我整理资料").name.equals("整理资料")
                &&date(parse("每星期六下午5点提醒我买菜").at).equals("2026-12-26T17:00"));
        check("资料摘录需要核对指定对象",ScheduleRules.namedScope("每周三十点摘录《会议.md》")
                &&ScheduleRules.quoted("每天十八点汇总「销售试点」").equals("销售试点"));
        check("日报固定目标和附件",d.thread==1&&d.attachment&&d.kind.equals("report")&&d.repeat.equals("daily")&&date(d.at).equals("2026-12-25T18:00"));
        check("异常通知与仅记录",parse("每天18点整理日报仅记录").policy.equals("silent")&&parse("每天18点整理日报异常时通知").policy.equals("exception"));
        check("工作日跨周末",date(parse("每个工作日 8:00 提醒我起床").at).equals("2026-12-28T08:00"));
        check("每周同日已过则顺延",date(parse("每周五上午9点给我周报").at).equals("2027-01-01T09:00"));
        check("错过多轮只向前计算下一个时间",date(ScheduleRules.next("daily",d.at,NOW+6*86400000L,ZONE)).equals("2026-12-31T18:00"));
        check("不重复补发一次性提醒",ScheduleRules.next("once",NOW,NOW,ZONE)==0);
        check("工作日不含双休日",date(ScheduleRules.next("weekdays",NOW,NOW,ZONE)).equals("2026-12-28T17:10"));
        ZoneId dst=ZoneId.of("America/New_York");
        long last=LocalDateTime.of(2026,3,7,9,30).atZone(dst).toInstant().toEpochMilli();
        check("夏令时按当地墙钟重复",ScheduleRules.next("daily",last,last,dst)==last+23*3600000L);
    }
    private static void writing(){
        check("口语交办保留原要求", "整理本周的工作。".equals(Rules.assignment("请帮我新建一项工作，整理本周的工作。"))
                &&"核对原件".equals(Rules.assignment("交办：核对原件")));
        check("普通提问不误建工作",Rules.assignment("怎么新建任务？")==null&&Rules.assignment("帮我整理工作安排")==null);
        String request="请帮我整理本周的工作计划，明天下午3点开会。";
        check("邮件正文和提问、翻译、只要主题分开",WritingReview.draftEmail("据此写一封简短的会议邀请邮件。只给我邮件正文，不要发出。")
                &&!WritingReview.draftEmail("帮我写邮件，只要标题")&&!WritingReview.draftEmail("这种邮件应该怎么写？")
                &&!WritingReview.draftEmail("翻译刚写的邮件")&&!WritingReview.draftEmail("不要写邮件，让我看看原文"));
        check("明示会议原时间保持原样",WritingReview.meetingTime(request).equals("明天下午3点"));
        check("多场会议不能自动选定一场",WritingReview.meetingTime("本周工作计划，明天9点开会，后天15:30开会").isEmpty());
        check("不把改期或不确定写成已知",WritingReview.meetingTime("会议安排在明天9点是否合适").isEmpty()
                &&WritingReview.meetingTime("请安排明天9点开会改到周五").isEmpty()
                &&WritingReview.meetingTime("根据工作计划，暂定明天下午三点开会").isEmpty());
        check("数字时间和口语时间都可用",WritingReview.meetingTime("会议时间为明天09:30，给我一份准备清单").equals("明天09:30")
                &&WritingReview.meetingTime("下周三上午十点开会，讨论新品试营业。给我做开会准备清单。").equals("下周三上午十点"));
        check("不擅自改变邮件和文体", WritingReview.meetingTime("请起草会议邀请邮件，明天3点开会，说明会前准备").isEmpty());
        check("普通写作时间不冒充会议",WritingReview.meetingTime("明天下午3点完成清单，回头再确定开会时间").isEmpty());
        java.time.LocalDate day=java.time.LocalDate.of(2026,12,22);
        String original="讨论项目A和项目B。责任人：张三（项目协调员）。完成时间：2026-12-27前。会议在2026-12-23。";
        String output=WritingReview.maskMissing(request,request,original,day);
        check("未提供的项目、人名和截止日不进正文",!output.contains("项目A")&&!output.contains("项目B")&&!output.contains("张三")
                &&!output.contains("2026-12-27")&&output.contains("2026-12-23")&&output.contains("待确认"));
        check("原文已有的姓名项目日期不被覆盖",WritingReview.maskMissing(request,original,original,day).equals(original));
        check("创作示例尊重用户要求",WritingReview.maskMissing("请举例说明","",original,day).equals(original));
        check("明确指派角色的姓名核实",WritingReview.maskMissing(request,"顾宁","负责人：顾宁，主持人：钱晨。",day).equals("负责人：顾宁，主持人：【人选待确认】。"));
        check("只追加时锁住原文，混合修改仍按整篇处理",WritingReview.appendOnly("请在结尾增加一段会后跟进，保留会议时间。")
                &&WritingReview.appendOnly("文末加上附件目录")&&!WritingReview.appendOnly("请在结尾增加计划，并删除第一段。")
                &&!WritingReview.appendOnly("在开头增加重点")&&!WritingReview.appendOnly("把时间改为周五"));
        check("追加沿用原文且去掉重复前缀",WritingReview.append("明天3点\n", "明天3点\n\n跟进").equals("明天3点\n\n\n跟进"));
        String title=WritingReview.listTitle("请在结尾增加会后跟进清单，保留会议时间。");
        check("从明确的追加要求提取清单名称",title.equals("会后跟进清单")&&WritingReview.listTitle("修改已有清单").isEmpty());
        String extra=WritingReview.checklist("跟踪项目进度",title,"跟踪项目进度","**会后跟进清单**\n- 跟踪项目进度。\n- 核对会议结论\n2. 核对会议结论\n* 联系未确认的同事");
        check("仅保留新的、互不重复的清单项",extra.equals("**会后跟进清单**\n- [ ] 核对会议结论\n- [ ] 联系未确认的同事"));
        check("保留原稿与具体要求分开",WritingReview.listFocus("请在结尾增加会后跟进清单，保留会议时间。",title).isEmpty()
                &&WritingReview.listFocus("在结尾增加会后跟进清单，保留会议时间，特别关注客流。",title).equals("特别关注客流"));
        String unsafe="**【日期待确认】** 15:00 已确认会议时间。\n- **12月23日** 9:00 完成任务并核对结果。\n请根据实际安排逐一勾选。\n- 已发送会议纪要。\n- 早上8点查看会议邀请\n- 向客户核实安排";
        check("无可用条目时留给调用方处理，不伪造清单",WritingReview.checklist("原文",title,request,unsafe).isEmpty());
        String safe=WritingReview.checklist("原文",title,request,unsafe+"\n- 联系参会同事核对决议。\n- 比对反馈和原始记录。");
        check("清除没有来源的时间、假设和已办声明，保留建议",safe.equals("**会后跟进清单**\n- [ ] 联系参会同事核对决议。\n- [ ] 比对反馈和原始记录。"));
        check("明确提供的时间可以作为行动依据",WritingReview.checklist("原文",title,"周五9:00 访谈客户","核对周五9:00 客户访谈记录").contains("9:00"));
        String full=WritingReview.append("原文",safe);
        check("末尾清单独立展示",WritingReview.checklistStart(full)==full.indexOf("\n- [ ] "));
        check("不吞掉混合段落、异常或超长清单",WritingReview.checklistStart(full+"\n附注")<0&&WritingReview.checklistStart(full+"\n- [ ] ")<0
                &&WritingReview.checklistStart("标题\n\n**清单**"+"\n- [ ] 一条建议".repeat(17))<0);
        String proposal="会前：整理本周工作计划，确认未完成任务，保留已给出的会议时间。\n会中：准备会议所需的资料和设备，确保会议顺利进行。\n会后：总结会议内容，并记录下周待办事项。";
        String padded=proposal+"\n【待补充】 已知日程：2026-12-22（周二） 未知信息：2026-12-23（周三）";
        check("加少量日期不能把计划变成成果",WritingReview.repeatsPlan(proposal,padded));
        check("共享小标题的独立正文仍可交付",!WritingReview.repeatsPlan(proposal,"会前：将还未确认的事项发给各项目联系人。会中：确认优先级，定好后续分工。会后：将每个结论和确认人记录在案。"));
    }
    private static void capture(){
        short[] pcm=new short[VoiceCapture.MAX+16000];
        int[] shown={-1,-1},reads={0};
        int length=VoiceCapture.read(pcm,(dest,offset,wanted)->{
            reads[0]++;int got=Math.min(wanted,513);
            java.util.Arrays.fill(dest,offset,offset+got,Short.MIN_VALUE);return got;
        },()->false,(peak,remaining)->{shown[0]=peak;shown[1]=remaining;});
        check("短读累加并严格限制 120 秒",length==1920000&&pcm[length-1]==Short.MIN_VALUE&&pcm[length]==0);
        check("峰值无符号溢出且倒计时归零",shown[0]==100&&shown[1]==0);
        reads[0]=0;
        length=VoiceCapture.read(pcm,(dest,offset,wanted)->{
            reads[0]++;java.util.Arrays.fill(dest,offset,offset+wanted,(short)0);return wanted;
        },()->reads[0]>=12,(peak,remaining)->{shown[0]=peak;shown[1]=remaining;});
        check("提前结束只读到最后一帧，静音无音量",length==19200&&reads[0]==12&&shown[0]==0&&shown[1]==119);
        length=VoiceCapture.read(pcm,(dest,offset,wanted)->{throw new AssertionError("不应再读");},()->true,(v,s)->{});
        check("已取消时不再采集",length==0);
        for(int bad:new int[]{0,-6,1601}){
            boolean failed=false;
            try{VoiceCapture.read(pcm,(dest,offset,wanted)->bad,()->false,(v,s)->{});}
            catch(IllegalStateException expected){failed=true;}
            check("中断或异常长度立即停止 "+bad,failed);
        }
    }
    private static void draft(){
        VoiceDraft d=new VoiceDraft("甲乙丙",2,1);
        check("反向选区替换",d.apply(d.original,"🌿",false,4).equals("甲🌿丙"));
        check("草稿已改动、正在输入或撤销时先核对",d.conflict("丙",false,false)&&d.conflict(d.original,true,false)
                &&d.conflict(d.original,false,true)&&!d.conflict(d.original,false,false));
        check("放在新草稿末尾",d.apply("丙","甲乙",true,3).equals("丙甲乙"));
        boolean failed=false;
        try{d.apply("丙","覆盖",false,8);}catch(IllegalArgumentException expected){failed=true;}
        check("旧识别结果不静默覆盖",failed);
        failed=false;
        try{d.apply("甲乙丙","无效追加",true,4);}catch(IllegalArgumentException expected){failed=true;}
        check("溢出时不截断新草稿",failed);
        check("无选区时在末尾插入",new VoiceDraft("🌿",-1,-1).apply("🌿","好",false,3).equals("🌿好"));
    }
    private static void documents(File dir)throws Exception{
        List<List<String>> csv=OfficeFiles.rows("单号,说明,值\r\nA,\"x,y\"\"z\",3\r\nB,\"多\n行\",4",',');
        check("引号、分隔符、转义、内嵌换行",csv.size()==3&&csv.get(1).get(1).equals("x,y\"z")&&csv.get(2).get(1).equals("多\n行"));
        check("最后一个空格保留",OfficeFiles.rows("a\t\t",'\t').get(0).size()==3);
        boolean refused=false;
        try{OfficeFiles.rows(",".repeat(256),',');}catch(IllegalArgumentException expected){refused=true;}
        check("超过 256 列不展开",refused);
        for(String ext:new String[]{"docx","xlsx","pptx"}){
            File file=new File(dir,"athena."+ext);
            String body=ext.equals("xlsx")?"任务,说明\n复核,=1+1\n归档,\"A, B\"":"# 日报\n复核 <A> & B 🌿\n"+"下一步\n".repeat(10);
            try(FileOutputStream stream=new FileOutputStream(file)){
                OfficeFiles.write(stream,ext,ext.equals("xlsx")?"列表.csv":"计划",body);
            }
            String read=OfficeFiles.read(file,ext);
            check(ext+" 生成及文字回读",file.length()>800&&read.contains("复核")&&read.contains(ext.equals("xlsx")?"=1+1":"<A> & B 🌿"));
        }
        File unsupported=new File(dir,"unsupported.docx");
        try(ZipOutputStream zip=new ZipOutputStream(new FileOutputStream(unsupported))){
            zip.putNextEntry(new ZipEntry("word/document.xml"));
            zip.write("<!DOCTYPE document><document><t>内容</t></document>".getBytes(StandardCharsets.UTF_8));
        }
        refused=false;
        try{OfficeFiles.read(unsupported,"docx");}catch(java.io.IOException expected){refused=true;}
        check("拒绝外部文档类型",refused);
    }
    private static void interop(File dir)throws Exception{
        String wb=OfficeFiles.read(new File(dir,"multi.xlsx"),"xlsx");
        check("按实际工作簿顺序和稀疏单元格预览多表",wb.startsWith("第二表\n\t\t第二条")&&wb.contains(OfficeFiles.SHEET+"第一表\n第一条"));
        check("正常读取其他工具写出的文档",OfficeFiles.read(new File(dir,"other.docx"),"docx").contains("外部回读"));
        String deck=OfficeFiles.read(new File(dir,"other.pptx"),"pptx");
        check("按用户排列的顺序阅读幻灯片",deck.contains("第二页")&&deck.indexOf("第二页")<deck.indexOf("第一页"));
    }
    public static void main(String[] args)throws Exception{
        File dir=new File(args[0]);
        if(args.length==2){interop(dir);System.out.println("INTEROP_OK "+count);return;}
        capture();draft();timing();writing();documents(dir);
        System.out.println("PERSONAL_JVM_OK "+count);
    }
}
