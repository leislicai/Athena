package cn.athena.mobile;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;

/** Fixed private audio sources for instrumentation. Cannot read caller-supplied paths. */
public final class SampleAudioProvider extends ContentProvider {
    static final Uri SAMPLE=Uri.parse("content://cn.athena.mobile.checks.synthetic/synthetic.wav");
    static final Uri REVISION=Uri.parse("content://cn.athena.mobile.checks.synthetic/revision.wav");
    static final Uri M4A=Uri.parse("content://cn.athena.mobile.checks.synthetic/synthetic.m4a");
    static final Uri MP3=Uri.parse("content://cn.athena.mobile.checks.synthetic/synthetic.mp3");
    static final Uri TOO_LONG=Uri.parse("content://cn.athena.mobile.checks.synthetic/overlong.wav");
    @Override public boolean onCreate(){return true;}
    @Override public String getType(Uri uri){return M4A.equals(uri)?"audio/mp4":MP3.equals(uri)?"audio/mpeg":"audio/wav";}
    @Override public ParcelFileDescriptor openFile(Uri uri,String mode)throws FileNotFoundException{
        if(!"r".equals(mode)||getContext()==null)throw new FileNotFoundException();
        if(M4A.equals(uri)||MP3.equals(uri)){
            String name=M4A.equals(uri)?"voice-test.m4a":"voice-test.mp3";
            File asset=new File(getContext().getCacheDir(),name);
            try(InputStream in=getContext().getAssets().open(name)){
                Files.write(asset.toPath(),TextFiles.readBytes(in,1048576));
                return ParcelFileDescriptor.open(asset,ParcelFileDescriptor.MODE_READ_ONLY);
            }catch(Exception e){throw new FileNotFoundException();}
        }
        if(!SAMPLE.equals(uri)&&!TOO_LONG.equals(uri)&&!REVISION.equals(uri))throw new FileNotFoundException();
        File file=new File(getContext().getCacheDir(),REVISION.equals(uri)?"revision.wav":TOO_LONG.equals(uri)?"overlong.wav":"fixture.wav");
        try(InputStream in=getContext().getAssets().open(REVISION.equals(uri)?"voice-revision.pcm":"voice-test.pcm")){
            byte[] data=TOO_LONG.equals(uri)?new byte[2*(LocalSpeech.MAX+LocalSpeech.RATE)]:TextFiles.readBytes(in,2*LocalSpeech.MAX);
            ByteBuffer wav=ByteBuffer.allocate(44+data.length).order(ByteOrder.LITTLE_ENDIAN);
            wav.putInt(0x46464952).putInt(data.length+36).putInt(0x45564157).putInt(0x20746d66).putInt(16);
            wav.putShort((short)1).putShort((short)1).putInt(16000).putInt(32000).putShort((short)2).putShort((short)16);
            wav.putInt(0x61746164).putInt(data.length).put(data);
            Files.write(file.toPath(),wav.array());
            return ParcelFileDescriptor.open(file,ParcelFileDescriptor.MODE_READ_ONLY);
        }catch(Exception e){throw new FileNotFoundException();}
    }
    @Override public Cursor query(Uri u,String[] p,String s,String[] a,String order){return null;}
    @Override public Uri insert(Uri u,ContentValues v){throw new UnsupportedOperationException();}
    @Override public int delete(Uri u,String s,String[] a){throw new UnsupportedOperationException();}
    @Override public int update(Uri u,ContentValues v,String s,String[] a){throw new UnsupportedOperationException();}
}
