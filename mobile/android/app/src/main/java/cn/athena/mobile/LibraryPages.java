package cn.athena.mobile;

import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

final class LibraryPages extends Ui {
    private static final ExecutorService IO=Executors.newSingleThreadExecutor();
    LibraryPages(MainActivity a){super(a);}

    void list(){
        top("资料","本机资料库");topIcon(R.drawable.ic_upload,"导入文本",this::chooseFile);profile();
        MainActivity.Route route=a.route();
        LinearLayout p=a.body;
        EditText query=add(p,field("搜索名称、版本或修改说明",route.query,100,1));gap(p,10);
        LinearLayout tabs=add(p,row());String[] labels={"全部","交付记录","个人资料"};
        for(int i=0;i<labels.length;i++){
            final int pos=i;
            TextView tab=grow(tabs,link(labels[i],()->{route.filter=pos;route.scroll=0;a.render();}));
            if(route.filter==i){tab.setBackground(round(accent,12,0));tab.setSelected(true);}else tab.setTextColor(muted);
        }
        LinearLayout result=add(p,col());List<Workspace.Doc> docs=db.documents(0);
        Runnable redraw=()->{
            result.removeAllViews();
            List<Workspace.Doc> pinned=new ArrayList<>(),others=new ArrayList<>();
            for(Workspace.Doc d:docs){
                if(!matches(d.label()+" "+d.note,route.query))continue;
                if(d.kind.equals("delivery")){if(route.filter!=2)pinned.add(d);}
                else if(route.filter!=1)others.add(d);
            }
            display(result,pinned,"交付记录");
            display(result,others,"个人资料");
            if(pinned.isEmpty()&&others.isEmpty()){
                empty(result,R.drawable.ic_library,docs.isEmpty()?"把资料带进工作":"没有匹配的资料",
                        docs.isEmpty()?"导入一份文本，或先从工作页生成清单。每个版本都能单独打开。":"试试其他关键词或筛选。");
            }
            gap(result,18);add(result,soft("导入文本文件",this::chooseFile));
            gap(result,8);add(result,small("支持 UTF-8 文本、Markdown 与 CSV，单个文件不超过 256 KB。只保存你选择的文件副本。"));
        };
        watch(query,s->{route.query=s;redraw.run();});redraw.run();
    }
    private void display(LinearLayout p,List<Workspace.Doc> docs,String title){
        if(docs.isEmpty())return;
        section(p,title,docs.size());LinearLayout panel=add(p,group());
        for(Workspace.Doc d:docs){
            String state=state(d);
            if(state.equals("待确认")&&!d.seen)state+=" · 未读";
            option(panel,d.kind.equals("delivery")?R.drawable.ic_checkfile:R.drawable.ic_doc,
                    d.label(),state+" · "+timestamp(d.created),()->a.read(d.id));
        }
    }
    private String state(Workspace.Doc d) {
        if(d.kind.equals("import"))return "本机导入";
        if(d.kind.equals("copy"))return "资料副本";
        Workspace.Task t=db.task(d.task);
        if(t.accepted==d.id)return "已确认版";
        if(t.delivery==d.id&&Rules.REVIEW.equals(t.status))return "待确认";
        return "历史版本";
    }
    void read(long id){
        Workspace.Doc d=db.doc(id);String state=state(d);
        Workspace.Task t=d.task>0?db.task(d.task):null;
        top("版本阅读",null);topIcon(R.drawable.ic_more,"文件操作",()->fileOptions(d));
        LinearLayout p=a.body;
        LinearLayout meta=add(p,row());fit(meta,tag(state+" · v"+d.version,
            state.equals("已确认版")?teal:violet,state.equals("已确认版")?tealTint:accent));
        add(meta,new View(a),0,1,1);if(t!=null)fit(meta,link("版本记录",()->versions(d)));
        gap(p,12);
        if(t!=null&&t.delivery!=id&&t.delivery>0&&Rules.REVIEW.equals(t.status)){
            add(p,hint("工作已经更新。这份历史稿只供查看。"));
            add(p,link("查看最新交付版 v"+t.version,()->a.read(t.delivery)));
        }
        if(t!=null&&t.accepted>0&&t.accepted!=id){
            add(p,hint("本版没有替换已确认的交付。"));
            add(p,link("打开已确认版 v"+t.version,()->a.read(t.accepted)));
        }
        if(!d.note.isEmpty()){add(p,hint(d.kind.equals("delivery")?"本次修改 · "+d.note:d.note));gap(p,12);}
        LinearLayout paper=add(p,panel());add(paper,small(timestamp(d.created)+" · 仅此设备"));
        gap(paper,13);add(paper,text(d.name,23,ink,true));
        gap(paper,13);divider(paper);gap(paper,17);
        TextView body=add(paper,text(d.body,16,ink,false));body.setLineSpacing(dp(4),1.27f);body.setTextIsSelectable(true);
        if(t!=null){gap(p,10);add(p,link("查看关联工作",()->a.task(t.id)));}
        if(t!=null&&t.delivery==id&&t.status.equals(Rules.REVIEW)){
            footer(pair(soft("要求修改",()->revision(d,t)),action("确认此版本",()->confirm(d,t))));
        }else footer(soft("带入对话",()->reference(d)));
        // A laid-out body may still be below the fold (large fonts, a long revision note).
        // Keep the dot until the first visible line of this exact version is ready for drawing.
        if(!d.seen)markWhenVisible(body,id);
    }
    private void markWhenVisible(TextView body,long id){
        android.view.ViewTreeObserver observer=body.getViewTreeObserver();
        android.view.ViewTreeObserver.OnPreDrawListener check=new android.view.ViewTreeObserver.OnPreDrawListener(){
            @Override public boolean onPreDraw(){
                android.graphics.Rect shown=new android.graphics.Rect();
                if(body.isShown()&&body.getLayout()!=null&&body.getGlobalVisibleRect(shown)
                        &&shown.height()>=Math.min(body.getHeight(),body.getLineHeight())){
                    body.getViewTreeObserver().removeOnPreDrawListener(this);
                    a.guard(()->db.read(id));
                }
                return true;
            }
        };
        observer.addOnPreDrawListener(check);
        body.addOnAttachStateChangeListener(new View.OnAttachStateChangeListener(){
            public void onViewAttachedToWindow(View v){}
            public void onViewDetachedFromWindow(View v){
                if(observer.isAlive())observer.removeOnPreDrawListener(check);
            }
        });
    }
    private void confirm(Workspace.Doc d,Workspace.Task t){
        if(!db.doc(d.id).seen){a.toast("请先滑动查看本版正文");return;}
        boolean draft=db.editor(Workspace.Editor.revision(d.id))!=null;
        a.confirm("确认清单 v"+d.version+"？",d.name+"\n\n本次验收会固定 v"+d.version+"，并结束这项工作和关联提醒。"+
                (draft?"\n\n还有未提交的修改草稿，继续确认将舍弃该草稿。":""),
                "确认 v"+d.version,()->{
                    a.mutate(()->db.decide(t.id,t.rev,d.id));
                    a.render();a.toast("已确认 v"+d.version);
                });
    }
    private void revision(Workspace.Doc d,Workspace.Task t) {
        if(!db.doc(d.id).seen){a.toast("请先滑动查看本版正文");return;}
        LinearLayout p=a.sheet("要求修改");
        String key=Workspace.Editor.revision(d.id);
        Workspace.Editor draft=db.editor(key);
        add(p,hint(draft==null?"先写修改要求，再核对新版正文。关闭后可从本版继续修改。":
                "已恢复本版本的修改草稿。更改要求后会重新生成预览。"));gap(p,12);
        if(draft!=null)add(p,link("舍弃修改草稿",()->a.confirm("舍弃修改草稿？","清除本次修改意见和预览，原稿不变。","舍弃",()->{
            db.dropEditor(key);revision(d,t);
        })));
        EditText note=add(p,field("具体要改什么？",draft==null?"":draft.heading,500,4));gap(p,8);
        watch(note,s->a.guard(()->db.saveEditor(key,s,draft!=null&&draft.heading.equals(s)?draft.body:null)));
        if(!d.body.contains("负责人"))add(p,soft("加一列负责人",()->{note.setText("加一列负责人");note.setSelection(note.length());}));
        gap(p,12);
        add(p,action("预览修改",()->{
            String reason=Rules.required(note.getText().toString(),500);
            Workspace.Editor saved=db.editor(key);
            String content=saved!=null&&saved.body!=null&&saved.heading.trim().equals(reason)?
                    saved.body:Rules.revise(d.body,reason,t.source,t.due,t.example);
            previewRevision(d,t,reason,content);
        }));
    }
    private void previewRevision(Workspace.Doc d,Workspace.Task t,String reason,String body){
        LinearLayout p=a.sheet("核对 v"+(d.version+1));
        add(p,hint(body.startsWith(d.body)?"已将要求附在文末。请直接编辑正文，确认符合你的意图再提交。":
                t.example?"示例中已填入三位虚构负责人，可以继续编辑。":"已加入负责人字段，请补全姓名。"));
        gap(p,12);EditText edited=add(p,field("修改后的正文",body,Rules.MAX_DOCUMENT,12));
        edited.setSelection(0);
        watch(edited,value->a.guard(()->db.saveEditor(Workspace.Editor.revision(d.id),reason,value)));
        gap(p,14);add(p,action("提交修改并生成 v"+(d.version+1),()->{
            a.mutate(()->db.revise(t.id,t.rev,d.id,reason,edited.getText().toString()));
            a.closeSheet();a.task(t.id);a.toast("新版已生成，请重新阅读后确认");
        }));
    }
    private void versions(Workspace.Doc d){
        LinearLayout p=a.sheet("版本记录");
        LinearLayout g=add(p,group());
        for(Workspace.Doc other:db.documents(d.task)){
            option(g,R.drawable.ic_layers,"v"+other.version+" · "+state(other),
                    other.id==d.id?"正在阅读":timestamp(other.created),()->a.read(other.id));
        }
    }
    void reference(Workspace.Doc d){
        Workspace.Chat chat=db.chat(a.selectedChat);
        Runnable apply=()->{db.draft(chat.id,chat.draft,d.id);a.thread(chat.id);a.toast("已引用 v"+d.version+"，尚未发送");};
        if(chat.ref!=0&&chat.ref!=d.id)a.confirm("替换当前引用？","原草稿文字会保留。","替换",apply);
        else apply.run();
    }
    private void fileOptions(Workspace.Doc d) {
        LinearLayout p=a.sheet("文件操作");
        LinearLayout g=add(p,group());
        option(g,R.drawable.ic_chat,"带入对话","固定 v"+d.version+"，发送前可移除",()->reference(d));
        if(d.task>0)option(g,R.drawable.ic_layers,"版本记录",null,()->versions(d));
        if(db.latest(d)&&(d.task==0||Rules.DONE.equals(db.task(d.task).status))){
            option(g,R.drawable.ic_copy,"另存资料副本","创建独立的下一个版本",()->{
                LinearLayout f=a.sheet("另存资料副本");
                add(f,hint("本次只更新资料库。原件和正式交付记录保持不变。"));gap(f,10);
                EditText body=add(f,field("副本正文",d.body,Rules.MAX_DOCUMENT,12));gap(f,10);
                add(f,action("保存副本 v"+(d.version+1),()->a.read(db.copy(d.id,body.getText().toString()))));
            });
        }
        option(g,R.drawable.ic_download,"导出为文本","导出副本由系统管理",()->{
            a.closeSheet();a.confirm("导出 v"+d.version+"？","仅导出当前版本的正文。选择第三方服务或共享目录时，副本可能离开设备。","选择保存位置",()->{
                a.exportId=d.id;
                Intent i=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("text/plain").putExtra(Intent.EXTRA_TITLE,d.name.replace('/','-')+"-v"+d.version+".txt");
                try{a.startActivityForResult(i,MainActivity.EXPORT);}catch(android.content.ActivityNotFoundException e){a.toast("此设备没有文件保存器");}
            });
        });
    }
    private void chooseFile(){
        Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
            .putExtra(Intent.EXTRA_MIME_TYPES,new String[]{"text/plain","text/markdown","text/csv","text/tab-separated-values"});
        try{a.startActivityForResult(i,MainActivity.IMPORT);}catch(android.content.ActivityNotFoundException e){a.toast("此设备没有文件选择器");}
    }
    void fileChosen(int request,Uri uri){
        if(!"content".equals(uri.getScheme())){a.toast("文件来源不可用");return;}
        long export=a.exportId;
        IO.execute(()->{
            try {
                if(request==MainActivity.IMPORT){
                    String label="导入的文本";
                    try(Cursor c=a.getContentResolver().query(uri,new String[]{OpenableColumns.DISPLAY_NAME},null,null,null)){
                        if(c!=null&&c.moveToFirst()&&!c.isNull(0))label=c.getString(0);
                    }
                    String body;
                    try(InputStream in=a.getContentResolver().openInputStream(uri)){
                        body=TextFiles.readDocument(in);
                    }
                    final String name=label.replaceAll("[\\p{Cntrl}/\\\\]","_");
                    a.runOnUiThread(()->{
                        if(a.isFinishing()||a.isDestroyed())return;
                        a.confirm("导入到本机？",name+"\n\n只保存所选文本的副本，不持续访问原文件。","导入",()->a.read(db.importText(name,body)));
                    });
                }else if(request==MainActivity.EXPORT&&export>0){
                    byte[] data=db.doc(export).body.getBytes(StandardCharsets.UTF_8);
                    try(OutputStream out=a.getContentResolver().openOutputStream(uri,"wt")){
                        if(out==null)throw new java.io.IOException();out.write(data);
                    }
                    a.runOnUiThread(()->a.toast("已导出当前版本"));
                }
            }catch(Exception ex){
                a.runOnUiThread(()->a.toast(request==MainActivity.IMPORT?"无法导入，请选择不超过 256 KB 的 UTF-8 文本":"导出未完成，请重新选择位置"));
            }
        });
    }
}
