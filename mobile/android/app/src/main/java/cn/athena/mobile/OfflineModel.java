package cn.athena.mobile;

import android.content.Context;
import android.os.StatFs;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;
import java.util.concurrent.CancellationException;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

/** Real, local Qwen inference. The private copy is installed lazily and verified before use. */
final class OfflineModel {
    static final String MODEL=BuildConfig.BALANCED?"Qwen3 · 1.7B":"Qwen3 · 0.6B";
    private static final String LARGE="57b8f39ce432d630eabb749fa5535281d72e8907b0f74d1e8a5147979ec7be8e";
    private static final String SMALL="9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031";
    static final String DIGEST=BuildConfig.BALANCED?LARGE:SMALL;
    static final long SIZE=BuildConfig.BALANCED?1257879200L:639446688L;
    static String unpackSize(){return BuildConfig.BALANCED?"1.26 GB":"640 MB";}
    private static File model(Context c,String digest){return new File(c.getNoBackupFilesDir(),"qwen-"+digest.substring(0,16)+".gguf");}
    private static File model(Context c){return model(c,DIGEST);}
    private static File temporary(Context c){return new File(c.getNoBackupFilesDir(),"qwen.tmp");}
    private static File[] copies(Context c){
        return new File[]{model(c,LARGE),model(c,SMALL),temporary(c)};
    }
    static long cachedBytes(Context c){
        long total=0;
        for(File f:copies(c))total+=f.length();
        return total;
    }
    // The user may have installed both profiles. Never enumerate or purge the rest of the directory.
    static synchronized boolean clearCopies(Context c){
        if(Assistant.active()!=null)return false;
        for(File f:copies(c))if(f.isFile()&&!f.delete())return false;
        return cachedBytes(c)==0;
    }
    static boolean ready(Context c){return model(c).length()==SIZE;}
    static String hex(byte[] digest){
        StringBuilder b=new StringBuilder();
        for(byte v:digest)b.append(Character.forDigit((v&255)/16,16)).append(Character.forDigit(v&15,16));
        return b.toString();
    }
    private static synchronized File prepare(Context c,BooleanSupplier stop,Consumer<String> progress)throws Exception{
        File p=model(c);
        if(ready(c))return p;
        File tmp=temporary(c);
        if(tmp.exists()&&!tmp.delete())throw new IOException("上次准备中断，请先到模型与连接清理解包副本");
        if(new StatFs(p.getParent()).getAvailableBytes()<SIZE+64L*1024*1024)
            throw new IOException("手机空间不足，请留出至少 "+(BuildConfig.BALANCED?"1.4 GB":"750 MB")+" 用于本机模型");
        try{
            MessageDigest md=MessageDigest.getInstance("SHA-256");
            try(InputStream in=c.getAssets().open("llm/qwen.gguf");
                FileOutputStream out=new FileOutputStream(tmp)){
                byte[] buffer=new byte[524288];long written=0;int last=-1;
                while(true){
                    if(stop.getAsBoolean())throw new CancellationException();
                    int n=in.read(buffer);if(n<0)break;
                    md.update(buffer,0,n);out.write(buffer,0,n);written+=n;
                    int percent=(int)(written*100/SIZE);
                    if(percent/5!=last){last=percent/5;progress.accept("首次准备本机模型  "+percent+"%");}
                }
                out.getFD().sync();
            }
            if(tmp.length()!=SIZE||!DIGEST.equals(hex(md.digest()))||!tmp.renameTo(p))
                throw new IOException("内置模型校验失败，请重新安装经过校验的应用包");
            return p;
        }finally{if(tmp.exists())tmp.delete();}
    }

    /** JNI callbacks deliver raw UTF-8 pieces, which can split Chinese characters. */
    static final class Sink {
        private final ByteArrayOutputStream bytes=new ByteArrayOutputStream();
        private final Consumer<String> output;
        private final BooleanSupplier stop;
        Sink(Consumer<String> output,BooleanSupplier stop){this.output=output;this.stop=stop;}
        public boolean cancelled(){return stop.getAsBoolean();}
        public void push(byte[] chunk){
            bytes.write(chunk,0,chunk.length);
            String value=text();
            if(!value.endsWith("\ufffd"))output.accept(value);
        }
        String text(){return new String(bytes.toByteArray(),StandardCharsets.UTF_8);}
    }
    static String prompt(List<String[]> messages){
        StringBuilder out=new StringBuilder();
        for(String[] msg:messages){
            String content=msg[1].replace("<|","＜|").replace("|>","|＞");
            out.append("<|im_start|>").append(msg[0]).append('\n').append(content).append("<|im_end|>\n");
        }
        out.append("<|im_start|>assistant\n<think>\n\n</think>\n\n");
        return out.toString();
    }
    static synchronized String generate(Context c,List<String[]> messages,int limit,BooleanSupplier cancelled,
            Consumer<String> progress,Consumer<String> publish)throws Exception{
        return generate(c,messages,limit,cancelled,progress,publish,n->{});
    }
    static synchronized String generate(Context c,List<String[]> messages,int limit,BooleanSupplier cancelled,
            Consumer<String> progress,Consumer<String> publish,java.util.function.LongConsumer usage)throws Exception{
        return generate(c,messages,limit,cancelled,progress,publish,usage,"");
    }
    static synchronized String generate(Context c,List<String[]> messages,int limit,BooleanSupplier cancelled,
            Consumer<String> progress,Consumer<String> publish,java.util.function.LongConsumer usage,String opening)throws Exception{
        System.loadLibrary("athena_llm");
        File file=prepare(c,cancelled,progress);
        progress.accept("本机思考中…");
        Sink sink=new Sink(value->publish.accept(opening+value),cancelled);
        int code=infer(file.getPath(),(prompt(messages)+opening).getBytes(StandardCharsets.UTF_8),limit,sink);
        if(code==-2||cancelled.getAsBoolean())throw new CancellationException();
        if(code==-3)throw new IOException("内容超出本机上下文，请缩短文字或改用更长上下文的模型");
        if(code==-1)throw new IOException("本机模型加载失败，请检查内存和安装包");
        String text=sink.text().trim();
        if((code<0&&code!=-5)||text.isEmpty())throw new IOException("没有得到完整回复，请重新生成");
        if(code>=0)usage.accept(code);
        text=opening+text;
        return code==-5?text+"\n\n（已达本机输出上限，可发送“继续”）":text;
    }
    private static native int infer(String path,byte[] prompt,int limit,Sink sink);
}
