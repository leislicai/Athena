package cn.athena.mobile;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;

/** Supply relevant local facts and distinguish a finished draft from planning notes. */
final class WorkBrief {
    private WorkBrief(){}
    static String day(LocalDate date){
        return date+"（周"+"一二三四五六日".charAt(date.getDayOfWeek().getValue()-1)+"）";
    }
    static String timeContext(String request){
        LocalDate today=LocalDate.now();
        StringBuilder brief=new StringBuilder();
        if(request.contains("明天")||request.contains("明日"))brief.append("明天是").append(day(today.plusDays(1))).append("。");
        if(request.contains("后天"))brief.append("后天是").append(day(today.plusDays(2))).append("。");
        if(request.contains("本周")||request.contains("这周"))
            brief.append("本周截至").append(day(today.with(java.time.DayOfWeek.SUNDAY))).append("。");
        if(request.matches("(?s).*(开会|会议|议程).*")){
            brief.append("保留已给出的会议时间。准备工作排在开会前。新增安排只用“会前、会中、会后”，不要另写日期、星期或具体钟点。");
        }
        return brief.toString();
    }
    static boolean wantsOverview(String request){
        return request.matches("(?s).*(工作计划|今天的工作|本周工作|本周的工作|工作进展|工作日报|工作周报|我的工作|我的待办|待办事项|还有哪些工作|工作安排|工作清单|已完成的任务).*");
    }
    static String facts(Workspace db,long exclude,long goal,boolean online){
        List<String> pending=new ArrayList<>(),confirmed=new ArrayList<>();
        LocalDate monday=LocalDate.now().with(java.time.DayOfWeek.MONDAY);
        for(Workspace.Task task:db.tasks()){
            if(task.example||task.id==exclude||task.status.equals(Rules.CANCELLED)||(goal>0&&task.goal!=goal))continue;
            String line="\n- "+task.title+"（"+task.label()+(task.due.isEmpty()?"":"，截止 "+task.due)+"）";
            if(Rules.undecided(task.status))pending.add(line);
            else if(task.accepted!=0&&!Instant.ofEpochMilli(task.updated).atZone(ZoneId.systemDefault()).toLocalDate().isBefore(monday))
                confirmed.add(line);
        }
        StringBuilder brief=new StringBuilder("手机内可核实的"+(goal>0?"关联":"个人")+"工作记录，未结 "+pending.size()+" 项，本周确认 "+confirmed.size()+" 项。");
        if(pending.isEmpty()&&confirmed.isEmpty())brief.append("暂无其他记录，不推断已完成任何事情。");
        pending.addAll(confirmed);
        for(String line:pending){
            if(brief.length()+line.length()>(online?3000:550)){brief.append("\n其余项目已省略。");break;}
            brief.append(line);
        }
        return brief.toString();
    }
    static String instructions(Workspace db,Workspace.Task task,String op,String note,boolean online){
        int sourceLimit=online?9000:1150;
        StringBuilder s=new StringBuilder("工作标题："+task.title);
        if(!task.goalName.isEmpty())s.append("\n关联目标：").append(task.goalName);
        boolean edit=op.equals("revision"),plan=op.equals("plan");
        // An explicitly requested extra checklist is generated in isolation. The previous version
        // stays in storage, so the model cannot remove a time or rewrite the rest by accident.
        String listTitle=edit?WritingReview.listTitle(note):"";
        if(!listTitle.isEmpty()){
            StringBuilder background=new StringBuilder("背景："+Assistant.clip(task.source,sourceLimit));
            if(!task.extra.isEmpty())background.append("\n补充要求：").append(Assistant.clip(task.extra,sourceLimit/2));
            String focus=WritingReview.listFocus(note,listTitle);
            if(!focus.isEmpty())background.append("\n补写要求：").append(focus);
            return background+"\n请给「"+listTitle+"」列出三到五条具体可执行的建议，每条都能独立核对。只写行动。";
        }
        if(!task.plan.isEmpty()&&!plan&&!edit)
            s.append("\n内部执行步骤（只作参考）：\n").append(Assistant.clip(task.plan,online?4800:560));
        if(!edit&&wantsOverview(task.source))
            s.append("\n").append(facts(db,task.id,task.goal,online));
        s.append("\n原始委托：").append(Assistant.clip(task.source,sourceLimit));
        if(!task.extra.isEmpty())s.append("\n补充要求：").append(Assistant.clip(task.extra,sourceLimit/2));
        boolean scheduled=!edit&&!plan&&!online&&!WritingReview.meetingTime(task.source+" "+task.extra).isEmpty();
        if(scheduled)return meetingPrompt(s.toString());
        s.append("\n").append(timeContext(task.source+" "+task.extra));
        if(edit){
            s.append("\n原文：\n").append(Assistant.clip(db.doc(task.delivery).body,online?12500:1340));
            s.append("\n用户的修改意见：").append(note);
            if(WritingReview.appendOnly(note)){
                s.append("\n原文由应用原样保留。请只写要追加的段落，给出段落标题和具体内容。不要重写原文或重复已有段落。");
            }else s.append("\n请直接写出修订后的完整正文。没有依据的事实标注待补充，保留未要求改动的内容。");
        }else if(plan){
            s.append("\n只写一份执行计划，列出 2 至 4 步怎样完成委托和每步的产出，注明缺少的事实。");
        }else{
            s.append("\n现在请直接写成可以交付给用户的成品正文。省略做法、步骤说明、内部计划和自我评价。");
            if(task.source.matches("(?s).*(邮件|邀请函|邀请信|通知函).*"))
                s.append("给出标题、称呼、正文和落款，缺少的人名用【待填写】。");
            if(wantsOverview(task.source))
                s.append("用具体工作清单列出已知日程、待办和建议安排。明确区分已确认事实和建议，保留用户提供的时间。");
            else if(task.source.matches("(?s).*(开会|会议|议程).*")&&!task.source.matches("(?s).*(邮件|邀请函|邀请信|通知函).*"))
                s.append("分会前、会中、会后三段。会中给出基于现有信息的议程草案，至少提出两个具体讨论问题。");
            s.append("未知信息用【待补充】。不声称做过发送、预约等外部操作。直接开始正文。");
        }
        return s.toString();
    }
    static String meetingPrompt(String source){
        return source+"\n请围绕这次会议，给出会前准备清单、会中需要讨论的问题和会后的跟进行动。列为建议，不另定具体日期、项目或人名。";
    }

    static String sources(Workspace db,Workspace.Task task){
        StringBuilder known=new StringBuilder(task.title+"\n"+task.source+"\n"+task.extra+"\n"+task.change+"\n"+task.goalName);
        if(task.sourceDoc>0)known.append('\n').append(db.doc(task.sourceDoc).body);
        if(task.delivery>0)known.append('\n').append(db.doc(task.delivery).body);
        if(task.operation.equals("execute"))known.append('\n').append(task.plan);
        if(wantsOverview(task.source))known.append('\n').append(facts(db,task.id,task.goal,false));
        return known.toString();
    }
}
