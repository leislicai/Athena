package cn.athena.mobile;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.view.Gravity;
import android.view.View;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

final class FilePages extends Ui {
    static final int TREE=33, SAVE=34;
    private static final ExecutorService IO=Executors.newSingleThreadExecutor();
    String exportFormat="";
    private int imageRequest=0;

    FilePages(MainActivity a){super(a);}
    void choose(){
        Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
        try{a.startActivityForResult(i,MainActivity.IMPORT);}catch(ActivityNotFoundException e){a.toast("此设备没有文件选择器");}
    }
    private void tree(){
        a.confirm("只读接入一个文件夹？","将保留你选择的目录的读取授权。只显示当前层的文件名，点选并确认后才导入副本。不会修改原件。",
                "选择文件夹",()->{
            Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
            try{a.startActivityForResult(i,TREE);}catch(ActivityNotFoundException e){a.toast("此设备不支持目录选择");}
        });
    }
    void chosen(int request,Uri uri){
        if(!"content".equals(uri.getScheme())){a.toast("文件来源不可用");return;}
        if(request==TREE){
            try{
                a.getContentResolver().takePersistableUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION);
                String value=uri.toString();
                long id=db.scalar("SELECT id FROM folders WHERE uri=?",value);
                String name=DocumentsContract.getTreeDocumentId(uri).replaceFirst("^.*[:/]","");
                if(name.isEmpty())name="已授权目录";
                if(id==0)id=db.insert("folders","name",name,"uri",value);
                db.db().execSQL("UPDATE folders SET hidden=0 WHERE id=?",new Object[]{id});
                a.push("folder",id);refreshFolder(id);
            }catch(Exception e){a.toast("此目录不支持持久读取，可直接单选文件导入");}
            return;
        }
        if(request==MainActivity.IMPORT){
            IO.execute(()->{
                try{
                    String label="导入的文本";
                    try(Cursor c=a.getContentResolver().query(uri,new String[]{OpenableColumns.DISPLAY_NAME},null,null,null)){
                        if(c!=null&&c.moveToFirst()&&!c.isNull(0))label=c.getString(0);
                    }
                    final String name=Assistant.clip(label.replaceAll("[\\p{Cntrl}/\\\\]","_"),156).replace("\n〔仅取节选〕","…");
                    final String type=a.getContentResolver().getType(uri);
                    ui(()->a.confirm("导入到本机？",name+"\n\n仅保存选中的文件副本。不会自动发送给模型。","导入",()->importFile(uri,name,type==null?"":type)));
                }catch(Exception e){ui(()->a.toast("无法读取文件信息，请重新选择"));}
            });
        }else if(request==SAVE||request==MainActivity.EXPORT){
            long id=a.exportId;String format=request==MainActivity.EXPORT?"txt":exportFormat;
            a.exportId=0;exportFormat="";
            if(id==0||format.isEmpty())return;
            IO.execute(()->{
                try(OutputStream out=a.getContentResolver().openOutputStream(uri,"wt")){
                    PortableFiles.export(a,db.doc(id),format,out);
                    ui(()->a.toast("已导出当前版本"));
                }catch(Exception|OutOfMemoryError e){ui(()->a.toast("导出未完成。可缩短内容或改用文本、PDF 格式。"));}
            });
        }
    }
    private void importFile(Uri uri,String name,String type){
        MainActivity.Route route=a.route();
        a.toast("正在读取资料…");
        IO.execute(()->{
            try(InputStream in=a.getContentResolver().openInputStream(uri)){
                long id=PortableFiles.store(a,db,name,type,in);
                ui(()->{if(a.route()==route&&a.sheet==null&&!a.voice.busy())a.read(id);else a.toast("已导入资料库");});
            }catch(Exception|OutOfMemoryError e){ui(()->a.toast("导入失败，请核对格式、大小、文件权限及是否加密"));}
        });
    }
    private void ui(Runnable r){a.handler.post(()->{if(!a.isDestroyed()&&!a.isFinishing())a.guard(r);});}
    void exportOptions(Workspace.Doc d){
        LinearLayout p=a.sheet("导出 v"+d.version);
        add(p,small("通过系统选择位置。选择第三方服务或共享目录时，副本可能离开设备。"));gap(p,10);
        LinearLayout g=add(p,group());
        if(!d.path.isEmpty())option(g,R.drawable.ic_download,"原始文件",d.name,()->save(d,"original"));
        if(!Assistant.canRead(d))return;
        String[] labels={"纯文本","Markdown","Word 文档","Excel 表格","PowerPoint 演示","PDF 文档","长图 PNG"};
        String[] ext={"txt","md","docx","xlsx","pptx","pdf","png"};
        for(int j=0;j<ext.length;j++){
            String format=ext[j];
            option(g,R.drawable.ic_doc,labels[j],"."+format,()->save(d,format));
        }
        gap(p,12);add(p,small("新格式根据当前版本的文字生成，保留原有版式请选择原始文件。长图适合短文档。"));
    }
    void save(Workspace.Doc d,String format){
        a.closeSheet();
        a.confirm("导出 v"+d.version+"？",d.label()+"\n\n"+(format.equals("original")?"原始文件":"将导出此版本的正文")+"。目标位置由系统文件提供方管理。",
                "选择保存位置",()->{
            a.exportId=d.id;exportFormat=format;
            String name=d.name.replaceAll("[/\\\\:*?\"<>|]","-");
            String result=format.equals("original")?name:name.replaceFirst("(?i)\\.(txt|md|csv|docx|xlsx|pptx|pdf)$","")+"-v"+d.version+"."+format;
            String mime=format.equals("original")?"application/octet-stream":OfficeFiles.mime(format);
            Intent i=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(mime).putExtra(Intent.EXTRA_TITLE,result);
            try{a.startActivityForResult(i,SAVE);}catch(ActivityNotFoundException e){a.toast("此设备没有文件保存器");}
        });
    }
    void page(LinearLayout parent,Workspace.Doc doc,int page,float scale){
        int request=++imageRequest;
        // Keep the last readable page in place until its replacement renders successfully.
        View previous=parent.findViewWithTag("page-status");
        if(previous!=null)parent.removeView(previous);
        boolean keep=parent.getChildCount()>0;
        LinearLayout status=col();status.setTag("page-status");
        parent.addView(status,0);add(status,small("正在校验原文件…"));
        IO.execute(()->{
            try{
                File file=PortableFiles.checked(a,doc);
                final Bitmap bitmap;final int count;
                if(doc.format.startsWith("pdf")){
                    try(PdfRenderer renderer=PortableFiles.pdf(file)){count=renderer.getPageCount();bitmap=PortableFiles.renderPage(renderer,page);}
                }else{count=1;bitmap=PortableFiles.image(file);}
                ui(()->{
                    if(request!=imageRequest||!parent.isAttachedToWindow()){bitmap.recycle();return;}
                    parent.removeAllViews();
                    if(count>1){
                        LinearLayout controls=add(parent,row());
                        grow(controls,link("上一页",()->page(parent,doc,page-1,scale))).setEnabled(page>0);
                        fit(controls,small((page+1)+" / "+count));
                        grow(controls,link("下一页",()->page(parent,doc,page+1,scale))).setEnabled(page+1<count);
                    }
                    HorizontalScrollView scroll=add(parent,new HorizontalScrollView(a));
                    ImageView view=new ImageView(a);view.setImageBitmap(bitmap);view.setAdjustViewBounds(true);
                    view.setContentDescription(doc.label()+" 第 "+(page+1)+" 页");
                    scroll.addView(view,new HorizontalScrollView.LayoutParams(Math.max(dp(200),(int)(parent.getWidth()*scale)),WRAP));
                    LinearLayout zoom=add(parent,row());
                    grow(zoom,link("缩小",()->page(parent,doc,page,scale-.5f))).setEnabled(scale>1f);
                    fit(zoom,small((int)(scale*100)+"%"));
                    grow(zoom,link("放大",()->page(parent,doc,page,scale+.5f))).setEnabled(scale<3f);
                });
            }catch(Exception|OutOfMemoryError e){ui(()->{
                if(request!=imageRequest||!parent.isAttachedToWindow())return;
                status.removeAllViews();
                add(status,hint("第 "+(page+1)+" 页未能打开。"+(keep?"已保留上次阅读的内容。":"请检查原文件或可用内存。")));
                add(status,link("重试本页",()->page(parent,doc,page,scale)));
            });}
        });
    }
    void table(LinearLayout parent,Workspace.Doc d,int sheet,int start){
        parent.removeAllViews();
        String[] sheets=d.format.equals("xlsx")?d.body.split(OfficeFiles.SHEET):new String[]{d.body};
        String content=sheets[sheet];
        if(d.format.equals("xlsx")){
            int i=content.indexOf('\n');String name=i<0?content:content.substring(0,i);
            if(sheets.length>1)add(parent,soft(name+" · 切换工作表",()->{
                String[] names=new String[sheets.length];for(int n=0;n<names.length;n++)names[n]=sheets[n].split("\n",2)[0];
                new android.app.AlertDialog.Builder(a).setTitle("工作表").setItems(names,(dialog,index)->table(parent,d,index,0)).show();
            }));
            else add(parent,small(name));
            content=i<0?"":content.substring(i+1);
        }
        List<List<String>> rows;
        try{rows=OfficeFiles.rows(content,d.name.toLowerCase(java.util.Locale.ROOT).endsWith(".csv")?',':'\t');}
        catch(IllegalArgumentException error){add(parent,hint(error.getMessage()));return;}
        HorizontalScrollView scroll=add(parent,new HorizontalScrollView(a));LinearLayout grid=col();scroll.addView(grid);
        int columns=1;
        for(List<String> cells:rows)columns=Math.max(columns,cells.size());
        int page=Math.min(40,Math.max(3,600/columns)),end=Math.min(rows.size(),start+page);
        for(int i=start;i<end;i++){
            LinearLayout row=add(grid,row());row.setBackgroundColor(i==0?accent:i%2==0?light:card);
            add(row,pad(small(""+(i+1)),6,8,6,8),44,WRAP);
            List<String> cells=rows.get(i);
            for(int col=0;col<columns;col++){
                String value=col<cells.size()?cells.get(col):"";
                TextView cell=add(row,pad(text(value,13,ink,i==0),8,9,8,9),124,WRAP);
                cell.setTextIsSelectable(true);
            }
        }
        if(rows.size()>page){
            LinearLayout actions=add(parent,row());
            grow(actions,link("上页",()->table(parent,d,sheet,Math.max(0,start-page)))).setEnabled(start>0);
            fit(actions,small((start+1)+"–"+end+" / "+rows.size()));
            grow(actions,link("下页",()->table(parent,d,sheet,end))).setEnabled(end<rows.size());
        }
    }
    void folders(){
        top("文件夹","只读接入");LinearLayout p=a.body;
        add(p,hint("只列出所选目录下一层文件。移出后可恢复，已导入副本始终独立。撤销读取授权后需要重新选择。"));
        gap(p,14);add(p,action("选择文件夹",this::tree));
        for(int h:new int[]{0,1}){
            LinearLayout group=null;
            try(Cursor c=db.rows("SELECT id,name FROM folders WHERE hidden=? ORDER BY id DESC",h)){
                while(c.moveToNext()){
                    if(group==null){section(p,h==0?"已接入":"已移出");group=add(p,group());}
                    long id=c.getLong(0);
                    option(group,R.drawable.ic_library,c.getString(1),h==0?"查看文件":"点按恢复",()->{
                        if(h==1)db.db().execSQL("UPDATE folders SET hidden=0 WHERE id=?",new Object[]{id});
                        a.push("folder",id);
                    });
                }
            }
        }
    }
    private String folderUri(long id){
        try(Cursor c=db.rows("SELECT uri FROM folders WHERE id=?",id)){Workspace.check(c.moveToFirst());return c.getString(0);}
    }
    void directory(long id){
        top("文件夹内容","只读");LinearLayout p=a.body;
        add(p,action("刷新文件列表",()->refreshFolder(id)));
        gap(p,12);LinearLayout g=add(p,group());
        try(Cursor c=db.rows("SELECT uri,name,mime FROM folder_files WHERE folder_id=? ORDER BY name",id)){
            while(c.moveToNext()){
                Uri uri=Uri.parse(c.getString(0));
                option(g,R.drawable.ic_doc,c.getString(1),"选择并导入副本",()->chosen(MainActivity.IMPORT,uri));
            }
        }
        if(g.getChildCount()==0)add(p,hint("尚未列出文件，点刷新重新读取。单次最多列出 200 个文件。"));
        add(p,link("从资料库移出",()->{db.db().execSQL("UPDATE folders SET hidden=1 WHERE id=?",new Object[]{id});a.back();}));
        add(p,link("撤销目录授权",()->a.confirm("撤销读取授权？","文件夹原件和已导入的副本不受影响，重新接入需再次选择目录。","撤销",()->{
            try{a.getContentResolver().releasePersistableUriPermission(Uri.parse(folderUri(id)),Intent.FLAG_GRANT_READ_URI_PERMISSION);}
            catch(SecurityException ignored){}
            db.write(()->{
                db.db().execSQL("DELETE FROM folder_files WHERE folder_id=?",new Object[]{id});
                db.db().execSQL("DELETE FROM folders WHERE id=?",new Object[]{id});return 0;
            });a.back();
        })));
    }
    private void refreshFolder(long id){
        Uri tree=Uri.parse(folderUri(id));a.toast("正在读取文件夹…");
        IO.execute(()->{
            try{
                Uri children=DocumentsContract.buildChildDocumentsUriUsingTree(tree,DocumentsContract.getTreeDocumentId(tree));
                List<String[]> files=new ArrayList<>();
                try(Cursor c=a.getContentResolver().query(children,new String[]{DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                        DocumentsContract.Document.COLUMN_DISPLAY_NAME,DocumentsContract.Document.COLUMN_MIME_TYPE},null,null,null)){
                    if(c==null)throw new java.io.IOException();
                    while(c.moveToNext()&&files.size()<200){
                        if(DocumentsContract.Document.MIME_TYPE_DIR.equals(c.getString(2)))continue;
                        Uri uri=DocumentsContract.buildDocumentUriUsingTree(tree,c.getString(0));
                        files.add(new String[]{uri.toString(),c.getString(1),c.getString(2)});
                    }
                }
                db.write(()->{
                    Workspace.check(folderUri(id).equals(tree.toString()));
                    db.db().execSQL("DELETE FROM folder_files WHERE folder_id=?",new Object[]{id});
                    for(String[] f:files)db.insert("folder_files","folder_id",id,"uri",f[0],"name",f[1],"mime",f[2]);return 0;
                });
                ui(()->{if(a.route().page.equals("folder")&&a.route().id==id)a.refresh();});
            }catch(Exception e){ui(()->a.toast("读取未完成，保留上次列表，请核对文件夹授权")); }
        });
    }
}
