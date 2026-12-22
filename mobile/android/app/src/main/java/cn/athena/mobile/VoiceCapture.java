package cn.athena.mobile;

import java.util.function.BooleanSupplier;

/** Mono signed 16-bit PCM. The AudioRecord adapter and synthetic sources use the same loop. */
final class VoiceCapture {
    static final int RATE=16000, SECONDS=120, MAX=RATE*SECONDS;
    private VoiceCapture(){}
    interface Source { int read(short[] pcm,int offset,int wanted); }
    interface Stream extends Source,AutoCloseable {
        @Override void close();
    }
    interface Input { Stream open(BooleanSupplier stopped); }
    interface Level { void update(int percent,int secondsLeft); }

    static int read(short[] pcm,Source source,BooleanSupplier stop,Level meter){
        int n=0,limit=Math.min(pcm.length,MAX),next=0;
        while(n<limit&&!stop.getAsBoolean()){
            int wanted=Math.min(RATE/10,limit-n);
            int count=source.read(pcm,n,wanted);
            if(count==0&&stop.getAsBoolean())break;
            if(count<=0||count>wanted)throw new IllegalStateException("录音数据中断");
            int peak=0;
            for(int i=n;i<n+count;i++)peak=Math.max(peak,Math.abs((int)pcm[i]));
            n+=count;
            if(n>=next||n==limit){
                meter.update(Math.min(100,(int)(Math.sqrt(peak/32768.0)*155)),SECONDS-n/RATE);
                next=n+RATE/10;
            }
        }
        return n;
    }
}
