package cn.athena.mobile;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.net.Uri;
import android.view.View;
import android.view.inputmethod.BaseInputConnection;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.Arrays;
import java.util.Locale;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** A single foreground microphone. The same binding is used in main, side and quick conversations. */
final class VoiceInput extends Ui {
    static final int REQUEST=31, FILE=32;
    private static final ExecutorService IO=Executors.newSingleThreadExecutor();
    private Session owner;
    private Binding pendingFile;
    private Binding pendingPermission;
    private boolean permissionReturned;

    VoiceInput(MainActivity a){super(a);}

    final class Binding {
        final EditText field;
        final LinearLayout status;
        final int max;
        int edits;
        Binding(EditText text,LinearLayout box,int limit){
            field=text;status=box;max=limit;
            watch(field,s->edits++);
            field.addOnAttachStateChangeListener(new View.OnAttachStateChangeListener(){
                final android.view.ViewTreeObserver.OnWindowFocusChangeListener focus=focused->{
                    if(focused)resumeCapture();
                    else if(owner!=null&&owner.binding==Binding.this&&!owner.transcribing)cancel();
                };
                public void onViewAttachedToWindow(View v){v.getViewTreeObserver().addOnWindowFocusChangeListener(focus);}
                public void onViewDetachedFromWindow(View v){
                    if(v.getViewTreeObserver().isAlive())v.getViewTreeObserver().removeOnWindowFocusChangeListener(focus);
                    if(owner!=null&&owner.binding==Binding.this)cancel();
                    if(pendingFile==Binding.this)pendingFile=null;
                    if(pendingPermission==Binding.this){pendingPermission=null;permissionReturned=false;}
                }
            });
        }
        View microphone(){
            View mic=icon(R.drawable.ic_mic,violet,"语音输入",()->start(this));
            mic.setTag(this);
            mic.setOnLongClickListener(v->{settings();return true;});
            return mic;
        }
        void choose(){
            if(!canRedraw()||!active())return;
            Intent intent=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("audio/*");
            pendingFile=this;
            try{a.startActivityForResult(intent,FILE);}
            catch(android.content.ActivityNotFoundException e){pendingFile=null;a.toast("未找到录音选择器");}
        }
        boolean active(){return !a.isDestroyed()&&!a.isFinishing()&&field.isAttachedToWindow();}
    }

    private final class Session {
        final Binding binding;
        final VoiceDraft draft;
        final int initialEdits;
        final String lang=LocalSpeech.language(a);
        volatile boolean stop,cancelled;
        int secondsLeft=VoiceCapture.SECONDS;
        TextView time;
        Session(Binding b){
            binding=b;initialEdits=b.edits;
            draft=new VoiceDraft(b.field.getText().toString(),b.field.getSelectionStart(),b.field.getSelectionEnd());
        }
        boolean transcribing;
        android.widget.ProgressBar level;
        boolean isCurrent(){return owner==this&&!cancelled&&binding.active();}
        void controls(boolean live){
            if(transcribing&&!live)return;
            transcribing=!live;
            LinearLayout box=binding.status;
            box.removeAllViews();
            LinearLayout line=add(box,pad(row(),10,0,4,0));
            line.setBackground(round(accent,14,0));
            time=grow(line,text(live?"录音中 · 剩余 2:00":"正在本机转写…",14,violet,true));
            time.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
            fit(line,link("取消",VoiceInput.this::cancel));
            if(live)fit(line,link("完成",()->{stop=true;controls(false);}));
            if(live){
                level=add(box,new android.widget.ProgressBar(a,null,android.R.attr.progressBarStyleHorizontal),FULL,7);
                level.setMax(100);level.setProgressTintList(android.content.res.ColorStateList.valueOf(teal));
                level.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            }
            gap(box,6);
        }
    }

    boolean busy(){return owner!=null;}
    boolean canRedraw(){return owner==null&&pendingFile==null&&pendingPermission==null;}
    void cancel(){
        if(owner==null)return;
        owner.cancelled=true;owner.stop=true;
        owner.binding.status.removeAllViews();
        owner=null;a.handler.post(a::afterInteraction);
    }
    void pause(){
        if(permissionReturned){permissionReturned=false;pendingPermission=null;}
        if(owner!=null)cancel();
    }
    void detach(){cancel();pendingFile=null;pendingPermission=null;}
    void focusLost(){
        // A bottom sheet owns a separate window. A delayed loss event for the Activity
        // must not cancel that sheet's recording. Its binding observes its own focus.
        if(owner!=null&&!owner.transcribing&&owner.binding.field.getRootView()==a.getWindow().getDecorView())cancel();
    }
    void settings(){
        LinearLayout p=a.sheet("语音输入设置");
        add(p,hint("SenseVoice 已内置。录音最长 120 秒，声音只在手机上处理。转写会填入草稿，发送前可编辑。"));
        section(p,"识别语言");
        LinearLayout list=add(p,group());
        for(int i=0;i<LocalSpeech.CODES.length;i++){
            String code=LocalSpeech.CODES[i];
            option(list,LocalSpeech.language(a).equals(code)?R.drawable.ic_ok:R.drawable.ic_mic,
                    LocalSpeech.NAMES[i],null,()->{a.local.edit().putString("language",code).apply();a.closeSheet();if(a.route().page.equals("settings"))a.refresh();a.toast("语音识别 · "+LocalSpeech.label(a));});
        }
        gap(p,10);add(p,small("切换对话、离开应用或点取消会放弃本段语音。也可以在对话的「＋」里导入录音。"));
    }
    private void start(Binding b){
        if(busy()){a.toast("请先完成当前转写");return;}
        if(!b.active())return;
        if(a.checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED){
            boolean asked=a.local.getBoolean("asked-voice",false);
            if(asked&&!a.shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO)){
                a.confirm("麦克风未开启","如需录音，可在系统设置中允许 Athena 使用麦克风。也可以从「＋」导入录音。","打开应用设置",
                        ()->a.startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                Uri.parse("package:"+a.getPackageName()))));
                return;
            }
            a.confirm("使用麦克风输入","录音只在本机转成文字，最多 120 秒。转写不会自动发送，取消后不保留声音。","继续",()->{
                pendingPermission=b;a.local.edit().putBoolean("asked-voice",true).apply();
                a.requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},REQUEST);
            });
            return;
        }
        begin(b,this::openMicrophone);
    }

    /** Bind a foreground audio stream to its original editor. The device adapter checks permission again. */
    void begin(Binding b,VoiceCapture.Input input){
        if(!canRedraw()||!b.active()||ReminderReceiver.foreground()!=a||!b.field.hasWindowFocus())return;
        Session s=owner=new Session(b);
        s.controls(true);
        IO.execute(()->record(s,input));
    }
    void permission(int[] grants){
        Binding b=pendingPermission;
        if(grants.length>0&&grants[0]==PackageManager.PERMISSION_GRANTED&&b!=null&&b.active()){
            // A permission dialog may return before the Activity or its quick sheet regains focus.
            permissionReturned=true;
            b.field.post(this::resumeCapture);
        }else{
            pendingPermission=null;permissionReturned=false;
            a.toast("未开始录音，可以继续打字或导入录音");a.afterInteraction();
        }
    }
    void resumeCapture(){
        Binding b=pendingPermission;
        if(!permissionReturned||b==null||!b.active()||ReminderReceiver.foreground()!=a||!b.field.hasWindowFocus())return;
        permissionReturned=false;pendingPermission=null;
        if(a.checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED)start(b);
    }

    private void record(Session s,VoiceCapture.Input input){
        if(s.cancelled)return;
        short[] pcm=null;
        try{
            pcm=new short[VoiceCapture.MAX];
            int samples;
            if(s.cancelled)return;
            long deadline=android.os.SystemClock.elapsedRealtime()+VoiceCapture.SECONDS*1000L;
            java.util.function.BooleanSupplier stopped=()->s.stop||android.os.SystemClock.elapsedRealtime()>=deadline;
            try(VoiceCapture.Stream stream=input.open(stopped)){
                samples=VoiceCapture.read(pcm,stream,stopped,
                        (meter,remaining)->a.handler.post(()->{
                            if(!s.isCurrent()||s.stop||s.transcribing)return;
                            s.level.setProgress(meter);
                            if(remaining!=s.secondsLeft){
                                s.secondsLeft=remaining;
                                s.time.setText(String.format(Locale.ROOT,"录音中 · 剩余 %d:%02d",remaining/60,remaining%60));
                            }
                        }));
            }
            if(!s.cancelled)transcribe(s,pcm,samples);
        }catch(RuntimeException e){fail(s,"录音中断，请检查麦克风权限或占用情况");}
        catch(OutOfMemoryError e){fail(s,"手机内存不足，请先关闭其他应用或使用键盘");}
        finally{if(pcm!=null)Arrays.fill(pcm,(short)0);}
    }

    private VoiceCapture.Stream openMicrophone(java.util.function.BooleanSupplier stopped){
        if(a.checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED)
            throw new SecurityException("没有录音权限");
        int min=AudioRecord.getMinBufferSize(VoiceCapture.RATE,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT);
        if(min<0)throw new IllegalStateException();
        AudioRecord mic=new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION,VoiceCapture.RATE,
                AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT,Math.max(min*2,16384));
        try{
            if(stopped.getAsBoolean())throw new java.util.concurrent.CancellationException();
            mic.startRecording();
            if(mic.getRecordingState()!=AudioRecord.RECORDSTATE_RECORDING)throw new IllegalStateException();
        }catch(RuntimeException error){mic.release();throw error;}
        return new VoiceCapture.Stream(){
            public int read(short[] buffer,int n,int wanted){
                // Some audio routes can stall on an incoming call. Keep each read bounded.
                long until=android.os.SystemClock.elapsedRealtime()+1500;
                int read;
                do{
                    read=mic.read(buffer,n,wanted,AudioRecord.READ_NON_BLOCKING);
                    if(read!=0)return read;
                    android.os.SystemClock.sleep(12);
                }while(!stopped.getAsBoolean()&&android.os.SystemClock.elapsedRealtime()<until);
                return 0;
            }
            public void close(){
                try{if(mic.getRecordingState()==AudioRecord.RECORDSTATE_RECORDING)mic.stop();}
                finally{mic.release();}
            }
        };
    }
    void file(Uri uri){
        Binding target=pendingFile;pendingFile=null;
        if(uri==null||target==null||!target.active()||busy())return;
        Session s=owner=new Session(target);
        s.controls(false);
        IO.execute(()->{
            try{
                short[] data=LocalSpeech.audioFile(a.getApplicationContext(),uri,()->s.cancelled);
                try{transcribe(s,data,data.length);}finally{Arrays.fill(data,(short)0);}
            }catch(Exception error){fail(s,"无法读取录音，请选择 120 秒内的 WAV、MP3 或 M4A");}
            catch(OutOfMemoryError e){fail(s,"手机内存不足，请关闭其他应用后再试");}
        });
    }
    private void transcribe(Session s,short[] pcm,int length){
        if(s.cancelled)return;
        if(length<3200){fail(s,"录音太短，请再试一次");return;}
        a.handler.post(()->{if(s.isCurrent())s.controls(false);});
        try{
            String text=LocalSpeech.recognize(a.getApplicationContext(),pcm,length,s.lang,()->s.cancelled);
            if(text.isEmpty())fail(s,"未听清，请靠近麦克风再试");
            else a.handler.post(()->{if(s.isCurrent())result(s,text);});
        }catch(CancellationException ignored){}
        catch(RuntimeException|LinkageError|OutOfMemoryError error){fail(s,"本机识别暂不可用，请释放内存或使用键盘");}
    }
    private void fail(Session s,String message){
        a.handler.post(()->{if(s.isCurrent()){cancel();a.toast(message);}});
    }
    private void result(Session s,String text){
        Binding b=s.binding;
        if(s.draft.conflict(b.field.getText().toString(),b.edits!=s.initialEdits,
                BaseInputConnection.getComposingSpanStart(b.field.getText())>=0)
                ||s.draft.original.length()+text.length()-(s.draft.end-s.draft.start)>b.max){
            b.status.removeAllViews();
            TextView tip=add(b.status,limit(small("草稿有改动，识别结果为「"+text+"」"),3));
            tip.setTextIsSelectable(true);
            add(b.status,pair(link("放弃转写",this::cancel),soft("追加到末尾",()->insert(s,text,true))));
        }else insert(s,text,false);
    }
    private void insert(Session s,String text,boolean append){
        if(!s.isCurrent())return;
        Binding b=s.binding;
        String result=s.draft.apply(b.field.getText().toString(),text,append,b.max);
        cancel();
        b.field.setText(result);
        b.field.setSelection(Math.min(b.field.length(),append?result.length():s.draft.start+text.length()));
    }
}
