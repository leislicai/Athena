package cn.athena.mobile;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;

/** Limit the stream itself. Document providers need not declare a size or a reliable MIME type. */
final class TextFiles {
    private TextFiles() {}
    static byte[] readBytes(InputStream in,int max) throws IOException {
        ByteArrayOutputStream out=new ByteArrayOutputStream();
        byte[] buffer=new byte[8192];
        int count;
        while((count=in.read(buffer))!=-1){
            if(out.size()+count>max)throw new IOException("文件太大");
            out.write(buffer,0,count);
        }
        return out.toByteArray();
    }
    static String readDocument(InputStream in) throws IOException {
        if(in==null)throw new IOException("无法读取内容");
        byte[] data=readBytes(in,Rules.MAX_DOCUMENT);
        String text=StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(data)).toString();
        return Rules.document(text);
    }
}
