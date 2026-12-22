package cn.athena.mobile;

import java.time.LocalDate;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Narrow, deterministic checks around free-form writing. This does not verify all factual claims. */
final class WritingReview {
    private WritingReview(){}
    private static final Pattern MEETING=Pattern.compile("开会|会议|例会|周会|评审会|复盘会|碰头会|座谈会");
    private static final Pattern ORGANIZE=Pattern.compile("工作计划|安排|准备|清单|待办|会前|议程|提纲|工作规划");
    private static final Pattern FORMAT=Pattern.compile("邮件|邀请|通知|纪要|记录|翻译|改写|润色|总结|回顾|新闻稿|演讲稿|发言稿|取消|改到|改期|提前到|延后|推迟|模板|复述|只[要写用]|表格|英文|[？?]");
    private static final Pattern FICTION=Pattern.compile("虚构|举例|模拟|假设|故事|小说|示例|样例|杜撰");
    private static final String DATE="(?:20\\d{2}[-年/.])?\\d{1,2}[-月/.]\\d{1,2}[日号]?";
    private static final Pattern CLOCK=Pattern.compile(
            "(?:(?:今天|明天|后天|今日|明日|后日|(?:本|下|这)?(?:周|星期)[一二三四五六日天]|"+DATE+")\\s*)?"
            +"(?:早上|上午|中午|下午|傍晚|晚上|凌晨)?\\s*"
            +"(?:(?:[01]?\\d|2[0-3])[:：][0-5]\\d|(?:[01]?\\d|2[0-3]|[零〇一二两三四五六七八九十]{1,3})[点时](?:半|[0-5]?\\d分?|[零〇一二两三四五六七八九十]{1,3}分)?)");
    private static final Pattern UNSOURCED=Pattern.compile(
            "(?:项目|客户|供应商|公司|部门)\\s*[A-Z](?![A-Za-z0-9])|(?<![A-Za-z0-9])[A-Z]\\s*(?:项目|客户|公司|部门)"
            +"|(?:张三|李四|王五|赵六|陈七|小明|小红)(?![一二三四五六七八九十百千万])"
            +"|(?:20\\d{2}[-年/.]\\d{1,2}[-月/.]\\d{1,2}[日号]?|\\d{1,2}月\\d{1,2}[日号])");
    private static final Pattern ASSIGNEE=Pattern.compile(
            "(?:责任人|负责人|经办人|跟进人|联系人|主持人|汇报人|对接人|发件人|签名|落款)[\\s*：:为是]{1,8}([\\u4e00-\\u9fff]{2,4})(?=[\\s（(，。；、,;）)*]|$)");

    static boolean draftEmail(String request){
        return request.matches("(?s).*(?:写|起草|草拟|拟一|撰写|拟定|代拟|生成|改成|改为).{0,30}邮件.*")
                &&!request.matches("(?s).*(?:不要写|别写|不用写|无须写|省略称呼|不要称呼|不加称呼|只[写需给要](?:我)?(?:一个|一行)?(?:主题|标题)|翻译|示例|怎么写|如何写|[？?]).*");
    }

    /** Only prefill an unambiguous meeting time quoted verbatim from an explicit planning request. */
    static String meetingTime(String request){
        if(request.length()>1200||!MEETING.matcher(request).find()||!ORGANIZE.matcher(request).find()
                ||FORMAT.matcher(request).find()||FICTION.matcher(request).find())return "";
        Matcher m=CLOCK.matcher(request);
        if(!m.find())return "";
        String value=m.group().trim();
        int start=m.start(),end=m.end();
        if(value.contains("\n")||value.matches(".*[点时]")&&end<request.length()
                &&"间段候长效期数的".indexOf(request.charAt(end))>=0)return "";
        if(start>0&&Character.isDigit(request.charAt(start-1)))return "";
        if(m.find())return "";
        String before=request.substring(Math.max(0,start-16),start),after=request.substring(end,Math.min(request.length(),end+16));
        if(!after.matches("^[\\s，,在到]{0,3}(?:开|召开|举行|参加|有|的|进行|要|是|去|办)?.{0,8}(?:开会|会议|例会|周会|评审会|复盘会|碰头会|座谈会).*")
                &&!before.matches(".*(?:开会|会议|例会|周会|评审会|复盘会|碰头会|座谈会)(?:时间|定于|定在|安排在|是|在|为|于|[：: ]){0,4}$"))return "";
        if(request.matches("(?s).*(?:可能|备选|或者|还是|如果|是否|暂定|待定|不确定|没定|不在|不是|不开会|不参加|没有会议|之前|之后|截止|截至).*"))return "";
        return value;
    }

    /** Only explicit append requests may lock the earlier text. A rewrite must remain a rewrite. */
    static boolean appendOnly(String instruction){
        String note=instruction.trim();
        if(note.matches("(?s).*(?:删除|删去|删掉|移除|替换|改为|改成|修改|改写|调整|重写|更新|改到|不要|不再|去掉|精简|缩短|前面|开头).*"))return false;
        return note.matches("(?s)^(?:请|麻烦|帮我|请帮我)?(?:只|仅)?(?:追加|(?:在|放在)?(?:文末|结尾|末尾|最后|原文后面)(?:处|部分)?(?:再)?(?:增加|新增|补充|添加|加上|加|补|写)).+");
    }

    private static final Pattern LIST_TITLE=Pattern.compile(
            "(?:增加|新增|补充|添加|追加|加上|加|补|写)(?:一份|一个|一张|一段)?([\\u4e00-\\u9fffA-Za-z0-9]{1,18}清单)");
    static String listTitle(String note){
        if(!appendOnly(note))return "";
        Matcher m=LIST_TITLE.matcher(note);
        return m.find()?m.group(1):"";
    }
    static String listFocus(String note,String title){
        if(title.isEmpty())return "";
        String tail=note.substring(note.indexOf(title)+title.length());
        // The old text is preserved by append(). Keep only instructions for the extra items.
        return tail.replaceAll("(?:保留|保持)(?:原有|原来|原文的?)?(?:会议时间|原稿|原文|时间)(?:不变)?","")
                .replaceAll("^[，。；、,\\s]+|[，。；、,\\s]+$","");
    }
    private static final Pattern CALENDAR=Pattern.compile(
            "(?:今天|明天|后天|今日|明日|后日|(?:本|下|这)?(?:周|星期)[一二三四五六日天]|"+DATE+"|[0-9]{1,2}[号日])");
    private static final Pattern NOT_ACTION=Pattern.compile(
            "【[^】]*待[^】]*】|已(?:经)?(?:确认|完成|发出|发送|提交|落实|通知|安排|处理|签收|预约|执行)"
            +"|请(?:根据|按实际|逐一勾选)|勾选|以下是|以上是|输出上限|感谢您的|如有需要|^说明[：:]");
    private static boolean unsourcedTime(String item,String sources,Pattern time){
        Matcher m=time.matcher(item);
        while(m.find()){
            String value=m.group().trim();
            if(!sources.contains(value))return true;
        }
        return false;
    }
    /** Return only independent actions. Never invent an item to make a short response look complete. */
    static String checklist(String original,String title,String sources,String suggestion){
        StringBuilder added=new StringBuilder("**"+title+"**");
        String known=normalize(original);
        int count=0;
        for(String candidate:suggestion.split("\\r?\\n")){
            String item=candidate.trim().replaceFirst("^(?:[-+•*]\\s+|\\d{1,2}[.、)]\\s*)?(?:\\[[ xX]\\]\\s*)?","").trim();
            String key=normalize(item);
            if(key.length()<4||key.equals(normalize(title))||item.endsWith("：")||item.endsWith(":")||item.startsWith("#")
                    ||known.contains(key)||item.startsWith("**")&&item.endsWith("**"))continue;
            String plain=item.replace("**","").replace("__","");
            if(NOT_ACTION.matcher(plain).find()||unsourcedTime(plain,sources,CLOCK)||unsourcedTime(plain,sources,CALENDAR)
                    ||(plain.contains("客户")&&!sources.contains("客户")))continue;
            added.append("\n- [ ] ").append(item);
            known+=" "+key;
            if(++count==16)break;
        }
        return count==0?"":added.toString();
    }

    /** Only convert the final, complete, contiguous checklist. Text, source and exports stay intact. */
    static int checklistStart(String text){
        int header=text.lastIndexOf("\n\n**");
        if(header<0)return -1;
        int line=text.indexOf("\n",header+4);
        if(line<0||!text.substring(header+4,line).endsWith("**"))return -1;
        String[] items=text.substring(line+1).split("\n",18);
        if(items.length>16)return -1;
        for(String item:items)if(!item.startsWith("- [ ] ")||item.substring(6).trim().isEmpty())return -1;
        return line;
    }

    static String append(String original,String addition){
        String text=addition.trim();
        if(text.startsWith(original))text=text.substring(original.length()).trim();
        if(text.isEmpty()||original.contains(text)||repeatsPlan(original,text))
            throw new IllegalArgumentException("没有生成独立的新增段落，请补充修改要求后再试");
        return original+"\n\n"+text;
    }

    static String opening(String time){
        return time.isEmpty()?"":"**会议时间**　"+time+"\n\n**会前准备建议**\n- ";
    }

    /** Leave creative writing and user-provided names intact. Preserve the original user material. */
    static String maskMissing(String request,String sources,String text,LocalDate today){
        if(FICTION.matcher(request).find())return text;
        String known=normalize(sources);
        if(sources.contains("明天")||sources.contains("明日"))known+=dateKeys(today.plusDays(1));
        if(sources.contains("后天"))known+=dateKeys(today.plusDays(2));
        if(sources.contains("今天")||sources.contains("今日"))known+=dateKeys(today);
        String value=replace(text,UNSOURCED,0,known);
        return replace(value,ASSIGNEE,1,known);
    }

    private static String dateKeys(LocalDate d){
        return " "+normalize(d.toString())+" "+d.getMonthValue()+"月"+d.getDayOfMonth()+"日 ";
    }
    private static String replace(String text,Pattern pattern,int group,String known){
        StringBuilder b=new StringBuilder();
        Matcher m=pattern.matcher(text);
        int position=0;
        while(m.find()){
            String word=m.group(group);
            if(known.contains(normalize(word))||word.matches(".*(?:待定|待确认|待补|人员|负责人|相关|团队|部门|各位|未定|未提供|未明确|不详|暂无|另定|自己|本人|建议|确认).*"))continue;
            String label=group==1?"人选":word.matches(".*\\d.*")?"日期":word.matches(".*[A-Z].*")?"名称":"姓名";
            b.append(text,position,m.start(group)).append("【").append(label).append("待确认】");
            position=m.end(group);
        }
        return position==0?text:b.append(text,position,text.length()).toString();
    }

    // A whole plan with a short unrelated tail is still a repeated plan. Shared headings alone are fine.
    static boolean repeatsPlan(String plan,String text){
        String p=normalize(plan),s=normalize(text);
        if(p.isEmpty())return false;
        if(p.equals(s))return true;
        if(p.length()<20||s.length()<20||s.length()>p.length()*1.65||s.length()*1.65<p.length())return false;
        Map<String,Integer> counts=new HashMap<>();int common=0;
        for(int i=0;i+5<=p.length();i++)counts.merge(p.substring(i,i+5),1,Integer::sum);
        for(int i=0;i+5<=s.length();i++){
            String part=s.substring(i,i+5);
            int n=counts.getOrDefault(part,0);
            if(n>0){common++;counts.put(part,n-1);}
        }
        return common>=.85*(Math.min(p.length(),s.length())-4);
    }
    private static String normalize(String value){return value.replaceAll("[^\\p{L}\\p{N}]","");}
}
