package cn.athena.mobile;

import java.time.LocalDate;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

public final class RulesTest {
    static int count;
    static void check(String name, boolean condition) {
        if (!condition) throw new AssertionError(name);
        System.out.println("PASS " + ++count + "  " + name);
    }
    public static void main(String[] args) throws Exception {
        if(args.length==1){
            for(String row:java.nio.file.Files.readAllLines(java.nio.file.Paths.get(args[0]))){
                String[] cells=row.split("\t",-1);
                boolean materials=Boolean.parseBoolean(cells[1]);
                check("与桌面真实分组和待处理一致 · "+cells[0]+(materials?" · 缺材料":""),
                    Rules.group(cells[0],materials).equals(cells[2])&&Rules.pending(cells[0])==Boolean.parseBoolean(cells[3]));
            }
        }
        for (String s : new String[]{"awaiting_start","plan_pending","paused","interrupted","blocked","awaiting_confirm"}) {
            check(s+" 需要行动",Rules.pending(s));
        }
        for (String s : new String[]{"planning","running","confirmed","cancelled"}) {
            check(s+" 不计待处理数字",!Rules.pending(s));
        }
        check("缺少材料单独归类", Rules.group("blocked",true).equals("needs_materials"));
        check("未读不可直接确认", !Rules.canDecide(Rules.REVIEW,4,4,3,3,false));
        check("旧交付失效", !Rules.canDecide(Rules.REVIEW,5,4,3,3,true));
        check("旧修订失效", !Rules.canDecide(Rules.REVIEW,4,4,4,3,true));
        check("已确认不可重复决定", !Rules.canDecide(Rules.DONE,4,4,3,3,true));
        check("正确的版本与修订可以决定", Rules.canDecide(Rules.REVIEW,4,4,3,3,true));
        check("旧版的稍后提醒失效", !Rules.notifyFor(Rules.REVIEW,4,3,true));
        check("已结束不再打扰", !Rules.notifyFor(Rules.CANCELLED,4,4,false));
        check("待开始可设置提醒", Rules.notifyFor(Rules.START,0,0,false));
        check("跨年日期", Rules.friday(LocalDate.of(2026,12,21),true).toString().equals("2027-01-01"));
        check("周末不建议已过期日期", Rules.friday(LocalDate.of(2026,12,26),false).toString().equals("2027-01-01"));
        check("分行与标点整理", Rules.lines("1. 访谈；2、归档。\n- 复核").equals(Arrays.asList("访谈","归档","复核")));
        String v1=Rules.compose(Rules.SOURCE,"2027-01-01",true,false);
        String v2=Rules.revise(v1,"加一列负责人",Rules.SOURCE,"2027-01-01",true);
        check("示例三条分工独立", !v1.contains("负责人")&&v2.contains("林知夏")&&v2.contains("周岚"));
        check("本人清单不捏造人名", Rules.compose("归档","",false,true).contains("待指定"));
        check("补充说明不覆盖手工编辑",Rules.revise("修订版","补充内容","其他","",false).startsWith("修订版"));
        check("本机指令返回真实待办",Rules.localReply("待办", List.of("记账")).contains("记账"));
        check("本机空列表",Rules.localReply("待办", Collections.emptyList()).contains("没有"));
        check("表情符号标题完整",Rules.title("📖".repeat(40)).equals("📖".repeat(36)));
        boolean invalid=false;
        try { Rules.required("   ",50); } catch(IllegalArgumentException e){invalid=true;}
        check("空白输入拒绝",invalid);
        String preserved="    标题  \r\n有内容\n";
        check("原始文本缩进和结尾换行不丢失",Rules.document(preserved).equals(preserved));
        byte[] original=preserved.getBytes(java.nio.charset.StandardCharsets.UTF_8);
        check("UTF-8 文本读写无损",TextFiles.readDocument(new java.io.ByteArrayInputStream(original)).equals(preserved));
        for(byte[] bytes:new byte[][]{new byte[]{(byte)0xc0,(byte)0x80},new byte[Rules.MAX_DOCUMENT+1]}){
            boolean failed=false;
            try{TextFiles.readDocument(new java.io.ByteArrayInputStream(bytes));}catch(java.io.IOException e){failed=true;}
            check("拒绝损坏的 UTF-8 和无长度声明的超大流",failed);
        }
        check("恰好 256 KiB 仍可导入",Rules.document("a".repeat(256*1024)).length()==Rules.MAX_DOCUMENT);
        for (String bad : new String[]{"\u0000test"," \n ","字".repeat(88_000),"w".repeat(256*1024+1)}) {
            boolean refused=false;
            try {Rules.document(bad);} catch (IllegalArgumentException e) {refused=true;}
            check("拒绝二进制、空白或超字节上限的正文",refused);
        }
    }
}
