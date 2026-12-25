package cn.athena.mobile;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Explicit Chinese time expressions only. Every match is shown for confirmation. */
final class ScheduleRules {
    static final String[] CODES={"once","daily","weekdays","weekly"};
    static final String[] REPEAT={"仅一次","每天","工作日","每周"};
    private static final String PREFIX="^(?:请)?(?:帮我|给我|麻烦你|为我)?(?:在)?";
    private static final Pattern DELAY=Pattern.compile(PREFIX+"(\\d{1,5}|[零〇一二两三四五六七八九十]{1,3}|半)(秒钟?|分钟?|小时|天)(?:以)?后[,，]?(?:请)?(?:帮我|给我)?提醒(?:我)?[：:,，]?(.+)$");
    private static final Pattern WALL=Pattern.compile(PREFIX+"(今天|明天|后天|每天|工作日|每个?工作日|(?:每|下|本|这)?(?:周|星期)[一二三四五六日天])?(上午|中午|下午|晚上|早上)?(\\d{1,2}|[零〇一二两三四五六七八九十]{1,3})(?:点|时|:|：)(半|\\d{1,2}|[零〇一二两三四五六七八九十]{1,3})?分?[,，]?(.*)$");
    static final class Draft {
        long at,thread,delayMillis;String repeat="once",kind="reminder",policy="always",name="",scope="";
        boolean attachment;
        Draft(long at,long thread){this.at=at;this.thread=thread;}
    }
    static String label(String repeat){
        for(int i=0;i<CODES.length;i++)if(CODES[i].equals(repeat))return REPEAT[i];
        throw new IllegalArgumentException("请选择定时频率");
    }
    private static int number(String value){
        if(value.matches("[0-9]+"))return Integer.parseInt(value);
        String digits="零一二三四五六七八九";
        value=value.replace('〇','零').replace('两','二');
        int ten=value.indexOf('十');
        if(ten<0){
            if(value.length()==1)return digits.indexOf(value);
            if(value.length()==2&&value.charAt(0)=='零')return digits.indexOf(value.charAt(1));
            return -1;
        }
        if(ten>1||ten+2<value.length())return -1;
        int left=ten==0?1:digits.indexOf(value.charAt(0));
        int right=ten+1==value.length()?0:digits.indexOf(value.charAt(ten+1));
        return left<1||right<0?-1:10*left+right;
    }
    private static final Pattern QUOTED=Pattern.compile("[「《“\"]([^」》”\"\\n]{1,180})[」》”\"]");
    static String quoted(String input){
        Matcher m=QUOTED.matcher(input);
        return m.find()?m.group(1).trim():"";
    }
    static boolean namedScope(String input){
        return !quoted(input).isEmpty()||input.matches("(?s).*(?:目标|资料|摘录|这项工作|这个工作|该工作|这份文件|指定文件|这份文档|那份文档|\\.(?i:md|txt|pdf|csv|docx|xlsx|pptx)).*");
    }
    static Draft parse(String raw,long now,long thread,ZoneId zone){
        String original=raw.trim();
        String input=original.replaceAll("\\s+","");
        Matcher delay=DELAY.matcher(input);
        if(delay.matches()){
            boolean half=delay.group(1).equals("半");
            if(half&&!delay.group(2).equals("小时"))return null;
            long count=half?30:number(delay.group(1));
            long scale=delay.group(2).startsWith("秒")?1000L:delay.group(2).startsWith("分")?60000L:
                    delay.group(2).equals("小时")?3600000L:86400000L;
            if(half)scale=60000L;
            if(count<=0||scale*count>365L*86400000)return null;
            Draft result=new Draft(now+scale*count,thread);result.delayMillis=scale*count;result.name=tail(original,delay.start(3));
            return result;
        }
        Matcher wall=WALL.matcher(input);
        if(!wall.matches())return null;
        String when=wall.group(1)==null?"":wall.group(1),ampm=wall.group(2),minute=wall.group(4);
        int hour=number(wall.group(3));
        int min=minute==null?0:"半".equals(minute)?30:number(minute);
        if(min<0||hour<0||min>=60||hour>=24)return null;
        if("晚上".equals(ampm)&&hour==12)hour=0;
        else if(("下午".equals(ampm)||"晚上".equals(ampm)||"中午".equals(ampm))&&hour<12)hour+=12;
        String text=wall.group(5).replaceFirst("^(?:请)?(?:帮我|给我|为我)?(?=提醒)","");
        boolean report=!text.startsWith("提醒")&&(text.contains("日报")||text.contains("周报")||text.contains("汇总")
                ||text.contains("工作报告")||text.contains("摘录"));
        if(!report&&!text.startsWith("提醒"))return null;
        ZonedDateTime current=java.time.Instant.ofEpochMilli(now).atZone(zone);
        LocalDate day=current.toLocalDate();
        String repeat="once";
        boolean namedDay=when.contains("周")||when.contains("星期");
        if(namedDay){
            if(when.startsWith("每"))repeat="weekly";
            int dow="一二三四五六日天".indexOf(when.charAt(when.length()-1))+1;
            DayOfWeek weekday=DayOfWeek.of(Math.min(7,dow));
            if(when.startsWith("下"))day=day.plusWeeks(1).with(weekday);
            else if(when.startsWith("这")||when.startsWith("本"))day=day.with(weekday);
            else day=day.with(java.time.temporal.TemporalAdjusters.nextOrSame(weekday));
        }else if(when.equals("每天"))repeat="daily";
        else if(when.endsWith("工作日"))repeat="weekdays";
        else if(when.equals("明天"))day=day.plusDays(1);
        else if(when.equals("后天"))day=day.plusDays(2);
        LocalTime clock=LocalTime.of(hour,min);
        if(repeat.equals("weekdays"))day=workday(day);
        long at=day.atTime(clock).atZone(zone).toInstant().toEpochMilli();
        if(at<=now){
            if(when.equals("今天")||when.startsWith("本")||when.startsWith("这"))return null;
            at=day.plusDays(namedDay?7:1).atTime(clock).atZone(zone).toInstant().toEpochMilli();
            if(repeat.equals("weekdays"))at=workday(day.plusDays(1)).atTime(clock).atZone(zone).toInstant().toEpochMilli();
        }
        Draft draft=new Draft(at,report&&text.contains("主聊")?1:thread);
        draft.repeat=repeat;draft.kind=report?"report":"reminder";
        String reminder=text.replaceFirst("^提醒(?:一下)?我?[：:,，]?","");
        draft.name=report?(text.contains("摘录")?"资料摘录":text.contains("周报")?"每周工作汇总":"工作日报"):tail(original,input.length()-reminder.length());
        if(draft.name.isEmpty())return null;
        draft.attachment=report&&(text.contains("附件")||text.contains("文件")||text.toLowerCase(java.util.Locale.ROOT).contains("markdown"));
        draft.policy=report&&text.contains("仅记录")?"silent":report&&text.contains("异常")?"exception":"always";
        return draft;
    }
    // Time expressions allow spaces, while the reminder itself is delivered verbatim.
    private static String tail(String original,int compactIndex){
        int i=0;
        for(int n=0;i<original.length()&&n<compactIndex;i++){
            char c=original.charAt(i);
            if(c!=' '&&(c<'\t'||c>'\r'))n++;
        }
        return original.substring(i).trim();
    }
    static LocalDate workday(LocalDate date){
        while(date.getDayOfWeek().getValue()>5)date=date.plusDays(1);
        return date;
    }
    static long next(String repeat,long previous,long now,ZoneId zone){
        if("once".equals(repeat))return 0;
        label(repeat);
        ZonedDateTime initial=java.time.Instant.ofEpochMilli(previous).atZone(zone);
        LocalDate date=initial.toLocalDate();
        LocalTime time=initial.toLocalTime();
        do{
            date=date.plusDays("weekly".equals(repeat)?7:1);
            if("weekdays".equals(repeat))date=workday(date);
        }while(date.atTime(time).atZone(zone).toInstant().toEpochMilli()<=now);
        return date.atTime(time).atZone(zone).toInstant().toEpochMilli();
    }
}
