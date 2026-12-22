package cn.athena.mobile;

import android.content.Context;
import android.media.AudioFormat;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.net.Uri;

import com.k2fsa.sherpa.onnx.OfflineRecognizer;
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig;
import com.k2fsa.sherpa.onnx.OfflineStream;
import com.k2fsa.sherpa.onnx.SpeechSegment;
import com.k2fsa.sherpa.onnx.Vad;
import com.k2fsa.sherpa.onnx.VadModelConfig;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Arrays;
import java.util.concurrent.CancellationException;
import java.util.function.BooleanSupplier;

/** DSH's locked SenseVoiceSmall INT8 model and Silero segmentation, on the phone. */
final class LocalSpeech {
    static final int RATE=VoiceCapture.RATE, SECONDS=VoiceCapture.SECONDS, MAX=VoiceCapture.MAX;
    static final String[] CODES={"auto","zh","yue","en","ja","ko"};
    static final String[] NAMES={"自动检测","普通话","粤语","英语","日语","韩语"};

    static String language(Context c){
        String value=c.getSharedPreferences("local-settings",0).getString("language","auto");
        for(String code:CODES)if(code.equals(value))return value;
        return "auto";
    }
    static String label(Context c){return NAMES[Arrays.asList(CODES).indexOf(language(c))];}

    static String recognize(Context c,short[] samples,int length,String language,BooleanSupplier cancelled){
        if(length<=0||length>MAX||length>samples.length)throw new IllegalArgumentException("请选择 120 秒以内的录音");
        if(!Arrays.asList(CODES).contains(language))throw new IllegalArgumentException("请选择识别语言");
        VadModelConfig detect=new VadModelConfig();
        detect.setNumThreads(2);detect.setSampleRate(RATE);
        detect.getSileroVadModelConfig().setModel("voice/silero_vad.onnx");
        detect.getSileroVadModelConfig().setThreshold(.5f);
        detect.getSileroVadModelConfig().setWindowSize(512);
        detect.getSileroVadModelConfig().setMinSilenceDuration(.5f);
        detect.getSileroVadModelConfig().setMinSpeechDuration(.25f);
        detect.getSileroVadModelConfig().setMaxSpeechDuration(30f);
        OfflineRecognizerConfig config=new OfflineRecognizerConfig();
        config.getModelConfig().setTokens("voice/tokens.txt");
        config.getModelConfig().setNumThreads(2);
        config.getModelConfig().getSenseVoice().setModel("voice/model.int8.onnx");
        config.getModelConfig().getSenseVoice().setLanguage(language);
        config.getModelConfig().getSenseVoice().setUseInverseTextNormalization(true);
        Vad vad=new Vad(c.getAssets(),detect);
        OfflineRecognizer recognizer=null;
        try {
            StringBuilder result=new StringBuilder();
            boolean first=true;
            float[] frame=new float[512];
            for(int i=0;i<length+512;i+=512){
                if(cancelled.getAsBoolean())throw new CancellationException();
                if(i<length){
                    for(int j=0;j<512;j++)frame[j]=i+j<length?samples[i+j]/32768f:0f;
                    vad.acceptWaveform(frame);
                }else vad.flush();
                while(!vad.empty()){
                    if(cancelled.getAsBoolean())throw new CancellationException();
                    SpeechSegment seg=vad.front();
                    float[] data=seg.getSamples();
                    if(first){
                        // Match the Mac worker's 300 ms onset restoration on a cold detector.
                        int start=Math.min(length,Math.max(0,seg.getStart()));
                        int padding=Math.min(start,4800);
                        float[] padded=new float[data.length+padding];
                        for(int j=0;j<padding;j++)padded[j]=samples[start-padding+j]/32768f;
                        System.arraycopy(data,0,padded,padding,data.length);
                        data=padded;first=false;
                    }
                    if(recognizer==null)recognizer=new OfflineRecognizer(c.getAssets(),config);
                    OfflineStream stream=recognizer.createStream();
                    try{
                        stream.acceptWaveform(data,RATE);
                        recognizer.decode(stream);
                        String text=recognizer.getResult(stream).getText().trim();
                        if(!text.isEmpty()){if(result.length()>0)result.append(' ');result.append(text);}
                    }finally{stream.release();}
                    vad.pop();
                }
            }
            return result.toString().trim();
        }finally{
            vad.release();
            if(recognizer!=null)recognizer.release();
        }
    }

    /** Decode only the selected content URI. Both announced and decoded duration are bounded. */
    static short[] audioFile(Context context,Uri uri,BooleanSupplier cancelled) throws IOException {
        if(uri==null||!"content".equals(uri.getScheme()))throw new IOException();
        MediaExtractor audio=new MediaExtractor();
        MediaCodec decoder=null;
        try{
            try(android.content.res.AssetFileDescriptor fd=context.getContentResolver().openAssetFileDescriptor(uri,"r")){
                if(fd==null||fd.getLength()>64L*1024*1024)throw new IOException();
                if(fd.getDeclaredLength()<0)audio.setDataSource(fd.getFileDescriptor());
                else audio.setDataSource(fd.getFileDescriptor(),fd.getStartOffset(),fd.getDeclaredLength());
            }
            MediaFormat format=null;
            for(int i=0;i<audio.getTrackCount();i++){
                MediaFormat track=audio.getTrackFormat(i);
                String type=track.getString(MediaFormat.KEY_MIME);
                if(type!=null&&type.startsWith("audio/")){format=track;audio.selectTrack(i);break;}
            }
            if(format==null)throw new IOException();
            if(format.containsKey(MediaFormat.KEY_DURATION)&&format.getLong(MediaFormat.KEY_DURATION)>SECONDS*1000000L)
                throw new IllegalArgumentException("单段录音不能超过 120 秒");
            int rate=format.getInteger(MediaFormat.KEY_SAMPLE_RATE),channels=format.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
            boolean raw="audio/raw".equals(format.getString(MediaFormat.KEY_MIME));
            if(!raw){
                decoder=MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME));
                decoder.configure(format,null,null,0);decoder.start();
            }
            ByteBuffer pcm=raw?ByteBuffer.allocate(262144):null;
            MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();
            short[] samples=new short[MAX];
            int n=0;long phase=0,until=android.os.SystemClock.elapsedRealtime()+45000L;
            boolean inDone=false,done=false;
            while(!done){
                if(cancelled.getAsBoolean())throw new CancellationException();
                if(android.os.SystemClock.elapsedRealtime()>until)throw new IOException();
                int bufferId=-1;
                if(raw){
                    pcm.clear();
                    int size=audio.readSampleData(pcm,0);
                    if(size<0)break;
                    pcm.position(0);pcm.limit(size);audio.advance();
                }else{
                    if(!inDone){
                        int slot=decoder.dequeueInputBuffer(5000);
                        if(slot>=0){
                            ByteBuffer input=decoder.getInputBuffer(slot);input.clear();
                            int count=audio.readSampleData(input,0);
                            if(count<0){decoder.queueInputBuffer(slot,0,0,0,MediaCodec.BUFFER_FLAG_END_OF_STREAM);inDone=true;}
                            else{decoder.queueInputBuffer(slot,0,count,audio.getSampleTime(),0);audio.advance();}
                        }
                    }
                    bufferId=decoder.dequeueOutputBuffer(info,5000);
                    if(bufferId==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED){
                        format=decoder.getOutputFormat();
                        rate=format.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                        channels=format.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                        continue;
                    }
                    if(bufferId<0)continue;
                    done=(info.flags&MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0;
                    pcm=decoder.getOutputBuffer(bufferId);pcm.position(info.offset);pcm.limit(info.offset+info.size);
                }
                if(channels<1||channels>8||rate<8000||rate>192000)throw new IOException();
                if(format.containsKey(MediaFormat.KEY_PCM_ENCODING)&&format.getInteger(MediaFormat.KEY_PCM_ENCODING)!=AudioFormat.ENCODING_PCM_16BIT)
                    throw new IOException();
                pcm.order(ByteOrder.LITTLE_ENDIAN);
                while(pcm.remaining()>=channels*2){
                    int sum=0;
                    for(int ch=0;ch<channels;ch++)sum+=pcm.getShort();
                    phase+=RATE;
                    while(phase>=rate){
                        phase-=rate;
                        if(n>=MAX)throw new IllegalArgumentException("单段录音不能超过 120 秒");
                        samples[n++]=(short)(sum/channels);
                    }
                }
                if(bufferId>=0)decoder.releaseOutputBuffer(bufferId,false);
            }
            return Arrays.copyOf(samples,n);
        }finally{if(decoder!=null)decoder.release();audio.release();}
    }
}
