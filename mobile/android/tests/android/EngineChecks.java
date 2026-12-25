package cn.athena.mobile;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.os.Bundle;
import android.os.SystemClock;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Arrays;
import java.util.concurrent.atomic.AtomicInteger;

public final class EngineChecks extends Instrumentation {
    private final StringBuilder out=new StringBuilder();
    int count;
    private void check(boolean ok,String label){
        if(!ok)throw new AssertionError(label);
        out.append("PASS ").append(++count).append("  ").append(label).append('\n');
    }
    @Override public void onCreate(Bundle args){super.onCreate(args);start();}
    @Override public void onStart(){
        int result=Activity.RESULT_CANCELED;
        try{
            Context ctx=getTargetContext();
            check(ctx.getPackageName().equals("cn.athena.mobile.checks"),"只在独立应用中测试");
            byte[] bytes;
            try(InputStream in=ctx.getAssets().open("voice-test.pcm")){
                bytes=TextFiles.readBytes(in,LocalSpeech.MAX*2);
            }
            short[] pcm=new short[bytes.length/2];
            ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(pcm);
            check(pcm.length>32000,"已加载合成普通话样本");
            for(String language:new String[]{"auto","zh"}){
                long start=SystemClock.elapsedRealtime();
                String words=LocalSpeech.recognize(ctx,pcm,pcm.length,language,()->false);
                out.append(language).append(" · ").append(SystemClock.elapsedRealtime()-start).append(" ms · ").append(words).append('\n');
                check(words.contains("工作计划")&&words.contains("下午")&&words.contains("开会"),"SenseVoice 真实音频 "+language);
            }
            for(String language:new String[]{"yue","en","ja","ko"}){
                try(InputStream in=ctx.getAssets().open("voice-"+language+".pcm")){
                    byte[] data=TextFiles.readBytes(in,LocalSpeech.MAX*2);
                    short[] sample=new short[data.length/2];
                    ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(sample);
                    long begin=SystemClock.elapsedRealtime();
                    String words=LocalSpeech.recognize(ctx,sample,sample.length,language,()->false);
                    out.append(language).append(" · ").append(SystemClock.elapsedRealtime()-begin).append(" ms · ").append(words).append('\n');
                    String match=language.equals("en")?"meeting":language.equals("ja")?"会議":language.equals("ko")?"회의":"[会會]";
                    check(java.util.regex.Pattern.compile(match,java.util.regex.Pattern.CASE_INSENSITIVE).matcher(words).find(),
                        "指定语言的真实音频含会议关键词 "+language);
                }
            }
            check(LocalSpeech.recognize(ctx,new short[32000],32000,"zh",()->false).isEmpty(),"静音不生成文字");
            String[] system={"system","你是 Athena，一个使用简体中文的工作助手。回答简短。"};
            String[] question={"user","请回复一个数字，17 加 25 等于多少？"};
            AtomicInteger deltas=new AtomicInteger();
            long start=SystemClock.elapsedRealtime();
            String answer=OfflineModel.generate(ctx,Arrays.asList(system,question),64,()->false,s->{},s->deltas.incrementAndGet());
            out.append("Qwen · ").append(SystemClock.elapsedRealtime()-start).append(" ms · ").append(answer).append('\n');
            check(answer.contains("42")&&deltas.get()>0,"真实本机生成及流式输出");
            try{
                OfflineModel.generate(ctx,Arrays.asList(system,question),64,()->true,s->{},s->{});
                throw new AssertionError("未取消");
            }catch(java.util.concurrent.CancellationException expected){check(true,"本机推理可停止");}
            check(OfflineModel.ready(ctx)&&OfflineModel.cachedBytes(ctx)>=OfflineModel.SIZE,"本机模型私有副本可复用");
            java.io.File marker=java.io.File.createTempFile("preserve-", ".txt",ctx.getNoBackupFilesDir());
            try{
                check(OfflineModel.clearCopies(ctx)&&!OfflineModel.ready(ctx)&&marker.isFile(),"只清理已知模型副本，保留其他文件");
            }finally{marker.delete();}
            result=Activity.RESULT_OK;
            out.append("ENGINE_OK ").append(count).append('\n');
        }catch(Throwable t){out.append("ENGINE_FAILED ").append(android.util.Log.getStackTraceString(t));}
        Bundle data=new Bundle();data.putString("stream","\n"+out);finish(result,data);
    }
}
