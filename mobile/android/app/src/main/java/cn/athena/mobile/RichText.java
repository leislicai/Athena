package cn.athena.mobile;

import android.graphics.Typeface;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.BackgroundColorSpan;
import android.text.style.ForegroundColorSpan;
import android.text.style.RelativeSizeSpan;
import android.text.style.StyleSpan;
import android.text.style.TypefaceSpan;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Readable native Markdown without executing HTML, loading remote images or opening URLs. */
final class RichText {
    private static final Pattern INLINE=Pattern.compile("\\*\\*([^*\\n]+)\\*\\*|`([^`\\n]+)`|\\[([^\\]]+)\\]\\(([^)]+)\\)");
    static CharSequence render(String source,Ui theme){
        if(source.length()>64000)return source;
        SpannableStringBuilder b=new SpannableStringBuilder();
        boolean pre=false;
        for(String line:source.split("\n",-1)){
            if(line.trim().startsWith("```")){pre=!pre;continue;}
            if(b.length()>0)b.append('\n');
            int offset=b.length();
            if(pre){
                b.append(line);
                mark(b,new TypefaceSpan("monospace"),offset);
                mark(b,new BackgroundColorSpan(theme.light),offset);
                continue;
            }
            int hashes=0;
            while(hashes<line.length()&&line.charAt(hashes)=='#')hashes++;
            boolean heading=hashes>0&&hashes<=6&&line.startsWith(" ",hashes);
            if(heading)line=line.substring(hashes+1);
            else if(line.startsWith("- ")||line.startsWith("* "))line="•  "+line.substring(2);
            else if(line.startsWith("> "))line="▏"+line.substring(2);
            Matcher m=INLINE.matcher(line);
            int start=0;
            while(m.find()){
                b.append(line,start,m.start());int at=b.length();
                if(m.group(1)!=null){b.append(m.group(1));mark(b,new StyleSpan(Typeface.BOLD),at);}
                else if(m.group(2)!=null){b.append(m.group(2));mark(b,new TypefaceSpan("monospace"),at);mark(b,new BackgroundColorSpan(theme.light),at);}
                else{b.append(m.group(3)).append(" (").append(m.group(4)).append(')');mark(b,new ForegroundColorSpan(theme.blue),at);}
                start=m.end();
            }
            b.append(line,start,line.length());
            if(heading){mark(b,new StyleSpan(Typeface.BOLD),offset);mark(b,new RelativeSizeSpan(hashes==1?1.28f:1.12f),offset);}
        }
        return b;
    }
    private static void mark(SpannableStringBuilder b,Object style,int at){
        if(b.length()>at)b.setSpan(style,at,b.length(),Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
    }
}
