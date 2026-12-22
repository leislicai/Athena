package cn.athena.mobile;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;
import javax.xml.parsers.SAXParserFactory;
import org.xml.sax.Attributes;
import org.xml.sax.SAXException;
import org.xml.sax.helpers.DefaultHandler;

/** Portable Office Open XML text, table and slide adapter. Never opens embedded links or macros. */
final class OfficeFiles {
    static final String SHEET="\n\u001e";
    static String extension(String name){
        return name.substring(name.lastIndexOf('.')+1).toLowerCase(Locale.ROOT);
    }
    static boolean office(String ext){return ext.equals("docx")||ext.equals("xlsx")||ext.equals("pptx");}
    static String mime(String ext){
        switch(ext){
            case "docx":return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
            case "xlsx":return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
            case "pptx":return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
            case "png":return "image/png";
            case "pdf":return "application/pdf";
            case "md":return "text/markdown";
            case "csv":return "text/csv";
            default:return "text/plain";
        }
    }
    private static final class Reader implements AutoCloseable{
        final ZipFile file;
        int budget=32*1024*1024;
        Reader(File source)throws IOException{file=new ZipFile(source);}
        @Override public void close()throws IOException{file.close();}
        void xml(String part,DefaultHandler handler)throws Exception{
            ZipEntry entry=file.getEntry(part);
            if(entry==null||entry.getSize()>budget||budget<1)throw new IOException("Office 文档缺少内容或过大");
            byte[] bytes;
            try(java.io.InputStream in=file.getInputStream(entry)){bytes=TextFiles.readBytes(in,Math.min(8*1024*1024,budget));}
            budget-=bytes.length;
            String text=new String(bytes,StandardCharsets.UTF_8);
            if(text.contains("<!DOCTYPE")||text.contains("<!ENTITY")||text.indexOf(0)>=0)throw new IOException("不支持此文档结构");
            SAXParserFactory factory=SAXParserFactory.newInstance();
            factory.setNamespaceAware(true);
            org.xml.sax.XMLReader parser=factory.newSAXParser().getXMLReader();
            parser.setEntityResolver((p,u)->{throw new SAXException("禁止外部引用");});
            parser.setContentHandler(handler);
            parser.parse(new org.xml.sax.InputSource(new java.io.StringReader(text)));
        }
        // Keep workbook/presentation order, even when an author has rearranged or hidden parts.
        List<String> orderedParts(boolean sheet,List<String> names)throws Exception{
            if(file.size()>5000)throw new IOException("文档部件过多");
            String dir=sheet?"xl/":"ppt/",root=sheet?"workbook.xml":"presentation.xml";
            String prefix=sheet?"worksheets/":"slides/";
            java.util.Map<String,String> paths=new java.util.HashMap<>();
            xml(dir+"_rels/"+root+".rels",new DefaultHandler(){
                @Override public void startElement(String u,String local,String q,Attributes attrs){
                    if(!"Relationship".equals(local)||"External".equalsIgnoreCase(attrs.getValue("TargetMode")))return;
                    String path=attrs.getValue("Target");
                    if(path==null)return;
                    if(path.startsWith("/"))path=path.substring(1);else path=dir+path;
                    if(!path.startsWith(dir+prefix)||!path.endsWith(".xml")||path.contains("..")||path.contains("\\")||path.contains(":"))return;
                    paths.put(attrs.getValue("Id"),path);
                }
            });
            List<String> parts=new ArrayList<>();
            xml(dir+root,new DefaultHandler(){
                @Override public void startElement(String u,String local,String q,Attributes attrs)throws SAXException{
                    if(!local.equals(sheet?"sheet":"sldId"))return;
                    String rid=attrs.getValue(REL.substring(0,REL.length()-1),"id");
                    if(rid==null)for(int k=0;k<attrs.getLength();k++){
                        if(attrs.getLocalName(k).equals("id")&&attrs.getURI(k).endsWith("/relationships"))rid=attrs.getValue(k);
                    }
                    String path=rid==null?null:paths.get(rid);
                    if(path==null||parts.size()>=500)throw new SAXException("文件缺少工作表或演示页");
                    parts.add(path);
                    if(sheet)names.add(attrs.getValue("name"));
                }
            });
            if(parts.isEmpty())throw new IOException("文件没有可读取的页");
            return parts;
        }
    }
    private static final class Text extends DefaultHandler {
        boolean span;
        final StringBuilder text;
        Text(StringBuilder out){text=out;}
        @Override public void startElement(String u,String name,String q,Attributes at){
            if(name.equals("t"))span=true;
            if(name.equals("tab"))text.append('\t');
            if(name.equals("br"))text.append('\n');
        }
        @Override public void characters(char[] chars,int start,int n)throws SAXException{
            if(span)text.append(chars,start,n);
            if(text.length()>Rules.MAX_DOCUMENT)throw new SAXException("文字过多");
        }
        @Override public void endElement(String u,String name,String q){
            if(name.equals("t"))span=false;
            if(name.equals("p"))text.append('\n');
        }
    }
    private static final class SheetReader extends DefaultHandler{
        String type="";int col;
        boolean value;
        final StringBuilder buffer=new StringBuilder(),out;
        final List<String> shared;
        SheetReader(StringBuilder out,List<String> shared){this.out=out;this.shared=shared;}
        @Override public void startElement(String u,String name,String q,Attributes at)throws SAXException{
            if(name.equals("row"))col=0;
            if(name.equals("c")){
                String ref=at.getValue("r");int index=0;
                if(ref!=null)for(int i=0;i<ref.length();i++){
                    char c=ref.charAt(i);if(c<'A'||c>'Z')break;index=index*26+c-'A'+1;
                    if(index>256)throw new SAXException("列数超过上限");
                }
                if(index==0)index=col+1;
                if(col>0)out.append('\t');
                while(col+1<index){out.append('\t');col++;}
                col=index;type=at.getValue("t");buffer.setLength(0);
            }
            if(name.equals("v")||name.equals("t"))value=true;
        }
        @Override public void characters(char[] ch,int from,int count){if(value)buffer.append(ch,from,count);}
        @Override public void endElement(String u,String name,String q)throws SAXException{
            if(name.equals("v")||name.equals("t"))value=false;
            if(name.equals("c")){
                String v=buffer.toString();
                if("s".equals(type)&&!v.isEmpty())v=shared.get(Integer.parseInt(v));
                out.append(v.replace('\t',' ').replace('\n',' '));
            }
            if(name.equals("row"))out.append('\n');
            if(out.length()>Rules.MAX_DOCUMENT)throw new SAXException("表格文本过多");
        }
    }
    static String read(File path,String ext)throws Exception{
        StringBuilder text=new StringBuilder();
        try(Reader z=new Reader(path)){
            if(ext.equals("docx"))z.xml("word/document.xml",new Text(text));
            else if(ext.equals("pptx")){
                int index=0;
                for(String name:z.orderedParts(false,Collections.emptyList())){
                    text.append("\n## 第 ").append(++index).append(" 页\n");
                    z.xml(name,new Text(text));
                }
            }else if(ext.equals("xlsx")){
                List<String> strings=new ArrayList<>(),names=new ArrayList<>();
                if(z.file.getEntry("xl/sharedStrings.xml")!=null)
                    z.xml("xl/sharedStrings.xml",new DefaultHandler(){
                        final StringBuilder one=new StringBuilder();boolean in;
                        @Override public void startElement(String u,String name,String q,Attributes at){
                            if(name.equals("si"))one.setLength(0);
                            if(name.equals("t"))in=true;
                        }
                        @Override public void characters(char[] ch,int from,int count){if(in)one.append(ch,from,count);}
                        @Override public void endElement(String u,String name,String q)throws SAXException{
                            if(name.equals("t"))in=false;
                            if(name.equals("si")){
                                if(strings.size()>100000)throw new SAXException("索引过大");
                                strings.add(one.toString());
                            }
                        }
                    });
                int number=0;
                for(String part:z.orderedParts(true,names)){
                    if(number>0)text.append(SHEET);
                    text.append(number<names.size()?names.get(number):"工作表 "+(number+1)).append('\n');
                    z.xml(part,new SheetReader(text,strings));number++;
                }
            }else throw new IOException("不支持此格式");
        }
        return Rules.document(text.toString().trim());
    }
    static List<List<String>> rows(String text,char divider){
        List<List<String>> rows=new ArrayList<>();
        List<String> cells=new ArrayList<>();StringBuilder v=new StringBuilder();
        boolean quoted=false;
        for(int i=0;i<text.length();i++){
            char c=text.charAt(i);
            if(c=='"'&&divider==','){
                if(quoted&&i+1<text.length()&&text.charAt(i+1)=='"'){i++;v.append('"');}
                else if(quoted||v.length()==0)quoted=!quoted;else v.append(c);
            }else if(!quoted&&(c==divider||c=='\n'||c=='\r')){
                cells.add(v.toString());v.setLength(0);
                if(c!=divider){
                    if(c=='\r'&&i+1<text.length()&&text.charAt(i+1)=='\n')i++;
                    rows.add(cells);cells=new ArrayList<>();
                }
            }else v.append(c);
            if(cells.size()>256||rows.size()>30000)throw new IllegalArgumentException("表格超过 256 列或 3 万行");
        }
        if(v.length()>0||!cells.isEmpty()){cells.add(v.toString());rows.add(cells);}
        if(rows.size()>30000||rows.stream().anyMatch(row->row.size()>256))
            throw new IllegalArgumentException("表格超过 256 列或 3 万行");
        return rows;
    }

    private static final String REL="http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
    private static final String SHEETS="http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    private static final String PPT="http://schemas.openxmlformats.org/presentationml/2006/main";
    private static final String DRAW="http://schemas.openxmlformats.org/drawingml/2006/main";
    private static final String PPTNS=" xmlns:p=\""+PPT+"\" xmlns:a=\""+DRAW+"\" xmlns:r=\""+REL.substring(0,REL.length()-1)+"\"";
    private static final String DOC="http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    private static String safe(String s){
        return s.replaceAll("[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F]","").replace("&","&amp;").replace("<","&lt;")
            .replace(">","&gt;").replace("\"","&quot;");
    }
    private static void part(ZipOutputStream z,String path,String body)throws IOException{
        z.putNextEntry(new ZipEntry(path));
        z.write(("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"+body).getBytes(StandardCharsets.UTF_8));
        z.closeEntry();
    }
    private static String rel(int id,String type,String target){
        return "<Relationship Id=\"rId"+id+"\" Type=\""+REL+type+"\" Target=\""+target+"\"/>";
    }
    private static String relationships(String body){
        return "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">"+body+"</Relationships>";
    }
    private static String type(String path,String type){
        return "<Override PartName=\"/"+path+"\" ContentType=\"application/vnd.openxmlformats-officedocument."+type+"+xml\"/>";
    }
    static void write(OutputStream out,String ext,String name,String source)throws IOException{
        String root,types;
        ZipOutputStream zip=new ZipOutputStream(out);
        if(ext.equals("docx")){
            root="word/document.xml";types=type(root,"wordprocessingml.document.main");
            StringBuilder body=new StringBuilder("<w:document xmlns:w=\""+DOC+"\"><w:body>");
            for(String line:source.split("\\r?\\n",-1)){
                boolean heading=line.startsWith("#");
                body.append("<w:p><w:r><w:rPr>").append(heading?"<w:b/><w:sz w:val=\"32\"/>":"<w:sz w:val=\"23\"/>")
                        .append("</w:rPr><w:t xml:space=\"preserve\">").append(safe(line.replaceFirst("^#{1,6} ",""))).append("</w:t></w:r></w:p>");
            }
            part(zip,root,body.append("<w:sectPr><w:pgSz w:w=\"11906\" w:h=\"16838\"/></w:sectPr></w:body></w:document>").toString());
        }else if(ext.equals("xlsx")){
            root="xl/workbook.xml";
            types=type(root,"spreadsheetml.sheet.main")+type("xl/worksheets/sheet1.xml","spreadsheetml.worksheet");
            part(zip,root,"<workbook xmlns=\""+SHEETS+"\" xmlns:r=\""+REL.substring(0,REL.length()-1)+
                    "\"><sheets><sheet name=\"Athena\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>");
            part(zip,"xl/_rels/workbook.xml.rels",relationships(rel(1,"worksheet","worksheets/sheet1.xml")));
            StringBuilder grid=new StringBuilder("<worksheet xmlns=\""+SHEETS+"\"><cols><col min=\"1\" max=\"256\" width=\"26\" customWidth=\"1\"/></cols><sheetData>");
            int ri=0;
            for(List<String> row:rows(source,extension(name).equals("csv")?',':source.indexOf('\t')>=0?'\t':source.contains("|")?'|':'\t')){
                grid.append("<row r=\"").append(++ri).append("\">");
                int col=0;
                for(String cell:row){
                    int x=++col;StringBuilder letters=new StringBuilder();
                    while(x>0){x--;letters.insert(0,(char)('A'+x%26));x/=26;}
                    if(cell.length()>32767)throw new IOException("单元格过长");
                    // Inline text prevents user or assistant text from being treated as a formula.
                    grid.append("<c r=\"").append(letters).append(ri).append("\" t=\"inlineStr\"><is><t xml:space=\"preserve\">")
                            .append(safe(cell)).append("</t></is></c>");
                }
                grid.append("</row>");
            }
            part(zip,"xl/worksheets/sheet1.xml",grid.append("</sheetData></worksheet>").toString());
        }else if(ext.equals("pptx")){
            root="ppt/presentation.xml";types=slides(zip,name,source);
        }else throw new IOException("未知文件格式");
        part(zip,"_rels/.rels",relationships(rel(1,"officeDocument",root)));
        part(zip,"[Content_Types].xml","<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">"+
                "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>"+
                "<Default Extension=\"xml\" ContentType=\"application/xml\"/>"+types+"</Types>");
        zip.finish();zip.flush();
    }
    private static String shape(int id,String text,int y,int h,int size,String color){
        return "<p:sp><p:nvSpPr><p:cNvPr id=\""+id+"\" name=\"Athena "+id+"\"/><p:cNvSpPr txBox=\"1\"/><p:nvPr/></p:nvSpPr>"+
            "<p:spPr><a:xfrm><a:off x=\"700000\" y=\""+y+"\"/><a:ext cx=\"10700000\" cy=\""+h+"\"/></a:xfrm>"+
            "<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr><a:normAutofit/></a:bodyPr><a:lstStyle/>"+
            "<a:p><a:r><a:rPr lang=\"zh-CN\" sz=\""+size+"\"><a:solidFill><a:srgbClr val=\""+color+"\"/></a:solidFill></a:rPr>"+
            "<a:t>"+safe(text)+"</a:t></a:r></a:p></p:txBody></p:sp>";
    }
    private static String tree(String shapes){
        return "<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>"+
            "<p:grpSpPr/>"+shapes+"</p:spTree></p:cSld>";
    }
    private static String slides(ZipOutputStream z,String title,String body)throws IOException{
        StringBuilder types=new StringBuilder(type("ppt/presentation.xml","presentationml.presentation.main"));
        String master="ppt/slideMasters/slideMaster1.xml",layout="ppt/slideLayouts/slideLayout1.xml";
        types.append(type(master,"presentationml.slideMaster")).append(type(layout,"presentationml.slideLayout"));
        part(z,master,"<p:sldMaster"+PPTNS+">"+tree("")+
            "<p:clrMap bg1=\"lt1\" tx1=\"dk1\" bg2=\"lt2\" tx2=\"dk2\" accent1=\"accent1\" accent2=\"accent2\" accent3=\"accent3\" accent4=\"accent4\" accent5=\"accent5\" accent6=\"accent6\" hlink=\"hlink\" folHlink=\"folHlink\"/>"+
            "<p:sldLayoutIdLst><p:sldLayoutId id=\"2147483649\" r:id=\"rId1\"/></p:sldLayoutIdLst></p:sldMaster>");
        part(z,layout,"<p:sldLayout"+PPTNS+" type=\"blank\" preserve=\"1\">"+tree("")+"</p:sldLayout>");
        part(z,"ppt/slideMasters/_rels/slideMaster1.xml.rels",relationships(rel(1,"slideLayout","../slideLayouts/slideLayout1.xml")));
        part(z,"ppt/slideLayouts/_rels/slideLayout1.xml.rels",relationships(rel(1,"slideMaster","../slideMasters/slideMaster1.xml")));
        StringBuilder ids=new StringBuilder(),rels=new StringBuilder(rel(1,"slideMaster","slideMasters/slideMaster1.xml"));
        List<String> lines=new ArrayList<>();
        for(String line:body.split("\\r?\\n")){
            String s=line.trim().replaceFirst("^#{1,6} ","");
            while(s.length()>0){
                int count=Math.min(32,s.codePointCount(0,s.length()));
                int end=s.offsetByCodePoints(0,count);
                lines.add(s.substring(0,end));s=s.substring(end);
                if(lines.size()>900)throw new IOException("幻灯片内容过长");
            }
        }
        int pages=Math.max(1,(lines.size()+8)/9);
        for(int i=1;i<=pages;i++){
            String path="slides/slide"+i+".xml";
            types.append(type("ppt/"+path,"presentationml.slide"));
            ids.append("<p:sldId id=\"").append(255+i).append("\" r:id=\"rId").append(1+i).append("\"/>");
            rels.append(rel(i+1,"slide",path));
            StringBuilder content=new StringBuilder(shape(2,title,400000,1000000,2900,"6145A5"));
            for(int row=0;row<9;row++){
                int idx=(i-1)*9+row;if(idx>=lines.size())break;
                content.append(shape(3+row,lines.get(idx),1500000+row*535000,520000,1920,"202333"));
            }
            content.append(shape(12,"Athena   /   "+i+"   ·   "+pages,6350000,330000,1100,"0C746E"));
            part(z,"ppt/"+path,"<p:sld"+PPTNS+">"+tree(content.toString())+"</p:sld>");
            part(z,"ppt/slides/_rels/slide"+i+".xml.rels",relationships(rel(1,"slideLayout","../slideLayouts/slideLayout1.xml")));
        }
        part(z,"ppt/presentation.xml","<p:presentation"+PPTNS+"><p:sldMasterIdLst><p:sldMasterId id=\"2147483648\" r:id=\"rId1\"/>"+
            "</p:sldMasterIdLst><p:sldIdLst>"+ids+"</p:sldIdLst><p:sldSz cx=\"12192000\" cy=\"6858000\"/><p:notesSz cx=\"6858000\" cy=\"9144000\"/></p:presentation>");
        part(z,"ppt/_rels/presentation.xml.rels",relationships(rels.toString()));
        return types.toString();
    }
}
