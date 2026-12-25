package cn.athena.mobile;

import android.Manifest;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.SystemClock;
import android.widget.EditText;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Arrays;

/**
 * Exercises the foreground controls, editors and real recognition with a synthetic stream.
 * No permission is granted or simulated. No AudioRecord is opened by this runner.
 */
public final class VoiceChecks extends JourneyChecks {
    @Override String suite(){return "VOICE";}
    private short[] sample;
    private final class Speech implements VoiceCapture.Stream {
        volatile boolean complete,closed;
        @Override public int read(short[] buffer,int offset,int wanted){
            if(closed)throw new IllegalStateException("read after close");
            SystemClock.sleep(14);
            int copy=Math.max(0,Math.min(wanted,sample.length-offset));
            if(copy>0)System.arraycopy(sample,offset,buffer,offset,copy);
            if(copy<wanted){
                Arrays.fill(buffer,offset+copy,offset+wanted,(short)0);
                complete=true;
            }
            return wanted;
        }
        @Override public void close(){closed=true;}
    }
    private Speech capture()throws Exception{
        Speech speech=new Speech();
        expect("录音前输入框所在窗口已获得焦点",()->require("语音输入").hasWindowFocus());
        ui(()->{
            VoiceInput.Binding b=(VoiceInput.Binding)require("语音输入").getTag();
            app.voice.begin(b,stop->speech);
            return null;
        });
        expect("合成音频进入录音控件",()->app.voice.busy()&&has("录音中 · 剩余*")&&has("取消")&&has("完成"));
        return speech;
    }
    private void compressed(Uri uri)throws Exception{
        short[] data=LocalSpeech.audioFile(app,uri,()->false);
        String result=LocalSpeech.recognize(app,data,data.length,"zh",()->false);
        results.append("\n").append(uri.getLastPathSegment()).append(" · ").append(result);
        expect("双声道压缩录音解码、重采样与识别",()->Math.abs(data.length-sample.length)<VoiceCapture.RATE
                &&result.contains("工作计划")&&result.contains("下午")&&result.contains("开会"));
    }
    @Override void exercise()throws Exception{
        expect("自测没有录音权限",()->app.checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_DENIED);
        try(InputStream in=app.getAssets().open("voice-test.pcm")){
            byte[] bytes=TextFiles.readBytes(in,VoiceCapture.MAX*2);
            sample=new short[bytes.length/2];
            ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(sample);
        }
        compressed(SampleAudioProvider.M4A);
        compressed(SampleAudioProvider.MP3);
        boolean rejected=false;
        try{LocalSpeech.audioFile(app,SampleAudioProvider.TOO_LONG,()->false);}
        catch(IllegalArgumentException over){rejected=over.getMessage().contains("120");}
        final boolean tooLong=rejected;
        expect("拒收超过 120 秒的录音",()->tooLong);
        String field=InteractionChecks.FIELD;
        enter(field,"开头结尾");
        ui(()->{((EditText)require(field)).setSelection(2);return null;});
        Speech first=capture();
        await("倒计时前进，原草稿仍在",5000,()->first.complete&&has("录音中 · 剩余 1:*")&&app.db.chat(1).draft.equals("开头结尾"));
        tap("发送");
        expect("录音过程中不发送",()->app.db.messages(1,1).isEmpty()&&app.voice.busy());
        tap("完成");
        await("结束采集释放音频源，在原光标处插入真实转写",20000,()->first.closed&&!app.voice.busy()
                &&app.db.chat(1).draft.startsWith("开头请帮我")&&app.db.chat(1).draft.endsWith("开会。结尾")&&app.db.messages(1,1).isEmpty());
        expect("录完光标位于转写末尾",()->{
            EditText input=(EditText)require(field);
            return input.getSelectionStart()==input.length()-2&&input.getSelectionEnd()==input.getSelectionStart();
        });
        enter(field,"请保存本句");
        Speech second=capture();
        await("采集中",4000,()->second.complete);
        tap("取消");
        expect("取消关闭音频源并保留文字",()->second.closed&&!app.voice.busy()&&app.db.chat(1).draft.equals("请保存本句"));
        Speech third=capture();
        await("采集时修改草稿",4000,()->third.complete);
        enter(field,"新内容");tap("完成");
        await("转写不可直接覆盖新内容",20000,()->third.closed&&has("放弃转写")&&has("追加到末尾"));
        tap("放弃转写");
        expect("放弃时保留编辑",()->app.db.chat(1).draft.equals("新内容")&&!app.voice.busy());
        tap("打开助手快捷面板");
        Speech quick=capture();
        ui(()->{app.voice.focusLost();return null;});
        expect("主窗口失焦不打断仍在前台的面板",()->app.voice.busy()&&has("完成"));
        await("快捷面板收到合成音频",4000,()->quick.complete);tap("完成");
        await("面板可用同一语音草稿",20000,()->quick.closed&&!app.voice.busy()&&app.db.chat(1).draft.contains("工作计划"));
        tap("关闭面板");enter(field,"离开前的草稿");
        Speech closing=capture();
        await("录音过程中进入后台",4000,()->closing.complete);
        ui(()->{app.voice.pause();return null;});
        expect("暂停采集释放音频源，不写入跨窗口识别",()->closing.closed&&!app.voice.busy()&&app.db.chat(1).draft.equals("离开前的草稿"));
        Speech switching=capture();
        await("采集时切换到旁聊",4000,()->switching.complete);
        ui(()->{app.thread(app.db.newChat("转写隔离"));return null;});
        expect("切换对话时放弃本段，两个会话草稿独立",()->switching.closed&&!app.voice.busy()&&app.db.chat(1).draft.equals("离开前的草稿")
                &&app.db.chat(app.route().id).draft.isEmpty());
        java.util.concurrent.atomic.AtomicBoolean tried=new java.util.concurrent.atomic.AtomicBoolean();
        ui(()->{
            VoiceInput.Binding b=(VoiceInput.Binding)require("语音输入").getTag();
            app.voice.begin(b,stop->{tried.set(true);throw new IllegalStateException("simulated audio device failure");});
            return null;
        });
        expect("音频设备启动失败后允许再次录音",()->tried.get()&&!app.voice.busy()&&has("语音输入")&&!has("完成"));
        expect("测试结束仍没有麦克风权限",()->app.checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_DENIED);
    }
}
