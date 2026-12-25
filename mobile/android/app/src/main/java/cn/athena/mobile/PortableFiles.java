package cn.athena.mobile;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.pdf.PdfDocument;
import android.graphics.pdf.PdfRenderer;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.text.Layout;
import android.text.StaticLayout;
import android.text.TextPaint;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/** Private, content-addressed original files. Readers are intentionally read-only. */
final class PortableFiles {
    static final long LIMIT=50L*1024*1024;
    static String format(String name,String mime){
        String ext=OfficeFiles.extension(name);
        if(OfficeFiles.office(ext))return ext;
        if(mime.equals("application/pdf")||ext.equals("pdf"))return "pdf";
        if(mime.startsWith("image/")||ext.matches("png|jpe?g|webp|bmp|heic"))return "image";
        if(ext.matches("doc|ppt|xls"))return "binary";
        return "";
    }
    private static String copy(InputStream in,OutputStream out)throws Exception{
        if(in==null)throw new IOException();
        MessageDigest digest=MessageDigest.getInstance("SHA-256");
        byte[] chunk=new byte[65536];
        long length=0;
        for(int read;(read=in.read(chunk))!=-1;){
            length+=read;
            if(length>LIMIT)throw new IllegalArgumentException("文件超过 50 MiB");
            digest.update(chunk,0,read);if(out!=null)out.write(chunk,0,read);
        }
        if(length==0)throw new IOException();
        return OfflineModel.hex(digest.digest());
    }
    static File checked(Context c,Workspace.Doc doc)throws Exception{
        if(!doc.path.matches("[0-9a-f]{64}"))throw new IOException();
        File original=new File(new File(c.getFilesDir(),"originals"),doc.path);
        try(InputStream stream=new FileInputStream(original)){
            if(!doc.path.equals(copy(stream,null)))throw new IOException("原件校验失败");
        }
        return original;
    }
    static long store(Context c,Workspace w,String name,String mime,InputStream input)throws Exception{
        String format=format(name,mime);
        if(format.isEmpty())return w.importText(name,TextFiles.readDocument(input));
        File dir=new File(c.getFilesDir(),"originals");
        if(!dir.isDirectory()&&!dir.mkdirs())throw new IOException();
        File staging=File.createTempFile("reading-",".part",dir);
        try{
            String digest;
            try(FileOutputStream out=new FileOutputStream(staging)){
                digest=copy(input,out);out.getFD().sync();
            }
            String text;
            if(format.equals("pdf")){
                try(PdfRenderer reader=pdf(staging)){
                    if(reader.getPageCount()==0)throw new IOException();
                    text=Build.VERSION.SDK_INT>=35?pdfText(reader):"";
                    if(text.trim().isEmpty())text="PDF 原件 · "+reader.getPageCount()+" 页，未提取到文字。";
                    else format="pdf-text";
                }
            }else if(format.equals("image")){
                BitmapFactory.Options options=new BitmapFactory.Options();options.inJustDecodeBounds=true;
                BitmapFactory.decodeFile(staging.getPath(),options);
                if(options.outWidth<=0||options.outHeight<=0)throw new IOException();
                text="图片原件 · "+options.outWidth+" × "+options.outHeight+" 像素";
            }else if(format.equals("binary")){
                text="旧版 Office 原件。可导出原文件后用兼容的应用打开。";
            }else{
                if(format.equals("xlsx")&&staging.length()>16L*1024*1024){
                    text="表格超过 16 MiB 预览上限。已保留原件，可导出后在兼容的应用中查看。";
                    format="unreadable";
                }else try{
                    text=OfficeFiles.read(staging,format);
                }catch(Exception e){
                    format="unreadable";
                    text="未能从这份 Office 文件中提取可读正文。已保留原件，可导出后用兼容的应用打开。";
                }
            }
            File target=new File(dir,digest);
            boolean fresh=!target.exists();
            if(!staging.renameTo(target))throw new IOException();
            try{
                return w.insert("documents","file_key",java.util.UUID.randomUUID(),"version",1,"name",Rules.required(name,180),
                        "body",Rules.document(text),"kind","import","seen",1,"note","","created",System.currentTimeMillis(),
                        "format",format,"path",digest);
            }catch(RuntimeException e){if(fresh)target.delete();throw e;}
        }finally{if(staging.exists())staging.delete();}
    }
    static PdfRenderer pdf(File file)throws IOException{
        ParcelFileDescriptor p=ParcelFileDescriptor.open(file,ParcelFileDescriptor.MODE_READ_ONLY);
        try{return new PdfRenderer(p);}catch(Exception e){p.close();throw e;}
    }
    private static String pdfText(PdfRenderer renderer){
        if(Build.VERSION.SDK_INT<35)return "";
        StringBuilder text=new StringBuilder();
        try{
            for(int i=0;i<Math.min(renderer.getPageCount(),40);i++){
                try(PdfRenderer.Page page=renderer.openPage(i)){
                    for(android.graphics.pdf.content.PdfPageTextContent block:page.getTextContents()){
                        text.append(block.getText()).append("\n");
                        if(text.length()>58000)return Assistant.clip(text.toString(),58000);
                    }
                }
            }
            if(renderer.getPageCount()>40&&text.length()>0)text.append("\n〔仅提取前 40 页〕");
            return text.toString().replace("\u0000","").trim();
        }catch(RuntimeException e){return "";}
    }
    static Bitmap renderPage(PdfRenderer renderer,int number){
        try(PdfRenderer.Page page=renderer.openPage(number)){
            float scale=Math.min(3f,2200f/Math.max(page.getHeight(),page.getWidth()));
            Bitmap b=Bitmap.createBitmap(Math.max(1,(int)(page.getWidth()*scale)),Math.max(1,(int)(page.getHeight()*scale)),Bitmap.Config.ARGB_8888);
            b.eraseColor(Color.WHITE);
            page.render(b,null,null,PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);return b;
        }
    }
    static Bitmap image(File source)throws IOException{
        BitmapFactory.Options o=new BitmapFactory.Options();
        o.inJustDecodeBounds=true;BitmapFactory.decodeFile(source.getPath(),o);
        o.inJustDecodeBounds=false;o.inSampleSize=1;
        while(Math.max(o.outHeight,o.outWidth)/o.inSampleSize>2400)o.inSampleSize*=2;
        Bitmap b=BitmapFactory.decodeFile(source.getPath(),o);
        if(b==null)throw new IOException();return b;
    }
    static void export(Context ctx,Workspace.Doc doc,String ext,OutputStream output)throws Exception{
        if(output==null)throw new IOException();
        if(ext.equals("original")){
            File source=checked(ctx,doc);
            try(InputStream in=new FileInputStream(source)){copy(in,output);}
        }else if(!Assistant.canRead(doc)){
            throw new IOException("文件没有可用的文字层，请导出原件");
        }else if(OfficeFiles.office(ext)){
            OfficeFiles.write(output,ext,doc.name,doc.body);
        }else if(ext.equals("pdf")||ext.equals("png")){
            paintDocument(doc,output,ext.equals("png"));
        }else output.write(doc.body.getBytes(StandardCharsets.UTF_8));
        output.flush();
    }
    private static void paintDocument(Workspace.Doc doc,OutputStream output,boolean image)throws IOException{
        TextPaint paint=new TextPaint(Paint.ANTI_ALIAS_FLAG);paint.setTextSize(13);paint.setColor(0xff202337);
        String body=doc.body.replace("\u001e","\n");
        StaticLayout layout=StaticLayout.Builder.obtain(body,0,body.length(),paint,499)
                .setAlignment(Layout.Alignment.ALIGN_NORMAL).setLineSpacing(3,1.16f).setIncludePad(false).build();
        int height=image?Math.max(460,layout.getHeight()+152):842;
        if(image&&height>3500)throw new IOException("图片过长，请改用 PDF");
        Bitmap bitmap=image?Bitmap.createBitmap(1190,height*2,Bitmap.Config.ARGB_8888):null;
        PdfDocument pdf=new PdfDocument();
        try{
            int first=0,pageNo=1;
            while(first<layout.getLineCount()){
                int y=layout.getLineTop(first),last=first+1;
                while(last<layout.getLineCount()&&layout.getLineBottom(last)-y<=height-152)last++;
                PdfDocument.Page page=image?null:pdf.startPage(new PdfDocument.PageInfo.Builder(595,height,pageNo).create());
                Canvas c=image?new Canvas(bitmap):page.getCanvas();
                if(image)c.scale(2,2);
                c.drawColor(Color.WHITE);
                TextPaint title=new TextPaint(paint);title.setTextSize(17);title.setFakeBoldText(true);
                title.setColor(0xff6145a5);
                c.drawText(android.text.TextUtils.ellipsize(doc.label(),title,499,android.text.TextUtils.TruncateAt.END).toString(),48,60,title);
                title.setStrokeWidth(1);c.drawLine(48,78,547,78,title);
                c.save();c.clipRect(48,96,547,96+layout.getLineBottom(last-1)-y);c.translate(48,96-y);layout.draw(c);c.restore();
                title.setTextSize(10);title.setColor(0xff536378);
                c.drawText("Athena     /     "+pageNo,48,height-32,title);
                if(image){
                    if(!bitmap.compress(Bitmap.CompressFormat.PNG,100,output))throw new IOException();
                    break;
                }
                pdf.finishPage(page);first=last;pageNo++;
                if(pageNo>250)throw new IOException("页数超过上限");
            }
            if(!image)pdf.writeTo(output);
        }finally{pdf.close();if(bitmap!=null)bitmap.recycle();}
    }
}
