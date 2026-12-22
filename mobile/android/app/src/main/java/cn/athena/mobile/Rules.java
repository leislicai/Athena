package cn.athena.mobile;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.List;

/** Pure policy shared by the renderer, SQLite transitions and JVM tests.
 * Task wire values mirror contracts/types.ts. Read state is per delivery, not throughSeq.
 */
final class Rules {
    static final String START = "awaiting_start", BLOCKED = "blocked", REVIEW = "awaiting_confirm";
    static final String DONE = "confirmed", CANCELLED = "cancelled";
    static final int MAX_DOCUMENT = 256 * 1024;
    static final long TEN_MINUTES = 600_000L;
    static final String EXAMPLE = "莲湖拜访跟进清单";
    static final String SOURCE = "核对三项需求，整理需求清单\n准备方案初稿，补充实施时间\n安排回访，确认参会人和议程";
    private Rules() {}

    static String group(String status, boolean materials) {
        switch (status) {
            case START: case REVIEW: case "plan_pending": return "needs_you";
            case BLOCKED: return materials ? "needs_materials" : "needs_you";
            case "planning": case "running": return "active";
            case "paused": case "interrupted": return "needs_resume";
            case DONE: case CANCELLED: return "";
            default: throw new IllegalArgumentException("未知工作状态");
        }
    }

    static boolean pending(String status) {
        String group = group(status, false);
        return !group.isEmpty() && !group.equals("active");
    }

    static String label(String status) {
        switch (status) {
            case START: return "待开始";
            case BLOCKED: return "待补充时间";
            case "planning": return "整理计划中";
            case "plan_pending": return "待确认计划";
            case "running": return "进行中";
            case "paused": return "已暂停";
            case "interrupted": return "待恢复";
            case REVIEW: return "待确认成果";
            case DONE: return "已确认";
            case CANCELLED: return "已取消";
            default: return "状态待核对";
        }
    }

    static boolean undecided(String status) {
        return !DONE.equals(status) && !CANCELLED.equals(status) && !group(status,false).isEmpty();
    }

    static boolean canDecide(String status, long delivery, long selected, long revision, long expected, boolean read) {
        return REVIEW.equals(status) && delivery > 0 && selected == delivery && revision == expected && read;
    }

    static boolean notifyFor(String status, long current, long linked, boolean actionable) {
        return actionable ? REVIEW.equals(status) && linked == current && current > 0 : undecided(status);
    }

    static LocalDate friday(LocalDate today, boolean next) {
        LocalDate friday = today.with(TemporalAdjusters.nextOrSame(DayOfWeek.FRIDAY));
        return next ? friday.plusWeeks(1) : friday;
    }

    static String required(String raw, int limit) {
        String s = raw == null ? "" : raw.trim();
        if (s.isEmpty()) throw new IllegalArgumentException("请先填写内容");
        if (s.length() > limit) throw new IllegalArgumentException("内容过长，请缩短后再试");
        return s;
    }

    static String document(String text) {
        required(text, MAX_DOCUMENT);
        if (text.indexOf('\0') >= 0 || text.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > MAX_DOCUMENT)
            throw new IllegalArgumentException("需要不超过 256 KB 的纯文本");
        return text; // Keep markdown indentation, trailing spaces and final line breaks exactly as supplied.
    }

    static String title(String raw) {
        String s = required(raw, 8000).split("[\\n。！？]", 2)[0].trim();
        return s.isEmpty() ? "新工作" : s.substring(0, s.offsetByCodePoints(0, Math.min(36, s.codePointCount(0, s.length()))));
    }

    /** Spoken commands open an editable form. Only an explicit tap creates a work item. */
    private static final java.util.regex.Pattern ASSIGN=java.util.regex.Pattern.compile(
            "^(?:请)?(?:帮我|为我|给我)?(?:交办[：:,，]|(?:新建|创建|添加|交办|记录)(?:一)?(?:项|个|条)?(?:工作|任务|待办)(?:[：:,，。 ]+|内容是|叫做|叫|是))\\s*(.+)$",
            java.util.regex.Pattern.DOTALL);
    static String assignment(String request){
        java.util.regex.Matcher match=ASSIGN.matcher(request.trim());
        return match.matches()&&!match.group(1).trim().isEmpty()?match.group(1).trim():null;
    }

    static List<String> lines(String source) {
        List<String> lines = new ArrayList<>();
        for (String raw : source.split("[\\n\\r；;。]+")) {
            String line = raw.trim().replaceFirst("^([-•*]|\\d{1,4}[.、)])\\s*", "").trim();
            if (!line.isEmpty()) lines.add(line);
        }
        if (lines.isEmpty()) lines.add(source.trim());
        return lines;
    }

    static String compose(String source, String due, boolean example, boolean owners) {
        List<String> lines = lines(required(source, 8000));
        String[] sample = {"林知夏", "陈予安", "周岚"};
        StringBuilder out = new StringBuilder();
        if (!due.isEmpty()) out.append("交付日期  ").append(due).append("\n\n");
        for (int i = 0; i < lines.size(); i++) {
            if (i > 0) out.append("\n\n");
            out.append(i + 1).append(".  ").append(lines.get(i));
            if (owners) out.append("\n    负责人  ").append(example && i < sample.length ? sample[i] : "待指定");
        }
        return out.toString();
    }

    static String revise(String current, String note, String source, String due, boolean example) {
        required(note, 500);
        if (note.contains("负责人") && !current.contains("负责人") &&
                current.equals(compose(source, due, example, false))) {
            return compose(source, due, example, true);
        }
        return current + "\n\n修改备注\n" + note.trim();
    }

    static String localReply(String message, List<String> waiting) {
        if (message.contains("待办") || message.contains("待处理") || message.contains("还有什么工作")) {
            if (waiting.isEmpty()) return "目前没有需要你处理的本机工作。";
            return "本机有 " + waiting.size() + " 项待处理\n\n" +
                String.join("\n", waiting.subList(0, Math.min(waiting.size(), 8))) +
                (waiting.size() > 8 ? "\n…其余可在工作页查看" : "");
        }
        if (message.startsWith("整理") && message.length() > 2) {
            String body = message.substring(2).replaceFirst("^[：:，\\s]+", "");
            if (!body.isEmpty()) return compose(body, "", false, false);
        }
        return "已记在这台手机上。可以将这条消息转为工作，或输入「待办」查看需要处理的事项。";
    }
}
