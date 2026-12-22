package cn.athena.mobile;

import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;

final class LibraryPages extends Ui {
    LibraryPages(MainActivity a){super(a);}

    void list(){
        top("资料","本机资料库");topIcon(R.drawable.ic_library,"文件夹",()->a.push("folders",0));topIcon(R.drawable.ic_upload,"导入文件",a.files::choose);profile();
        MainActivity.Route route=a.route();
        LinearLayout p=a.body;
        EditText query=add(p,field("搜索名称、版本或修改说明",route.query,100,1));gap(p,10);
        LinearLayout tabs=add(p,row());String[] labels={"全部","交付记录","个人资料"};
        for(int i=0;i<labels.length;i++){
            final int pos=i;
            TextView tab=grow(tabs,link(labels[i],()->{route.filter=pos;route.scroll=0;a.render();}));
            if(route.filter==i){tab.setBackground(round(accent,12,0));tab.setSelected(true);}else tab.setTextColor(muted);
        }
        LinearLayout other=add(p,row());
        for(int index=3;index<=5;index++){
            final int target=index;String label=index==3?"最近使用":index==4?"已置顶":"已移出";
            TextView tab=grow(other,link(label,()->{route.filter=target;route.scroll=0;a.render();}));
            if(route.filter==index){tab.setBackground(round(accent,12,0));tab.setSelected(true);}else tab.setTextColor(muted);
        }
        LinearLayout result=add(p,col());List<Workspace.Doc> docs=db.documents(0);
        if(route.filter==5){
            docs.clear();
            try(android.database.Cursor c=db.rows("SELECT id,file_key,version,task_id,name,substr(body,1,140),kind,seen,note,created,pinned,hidden,opened,format,path FROM documents WHERE hidden=1 ORDER BY id DESC")){
                while(c.moveToNext())docs.add(new Workspace.Doc(c));
            }
        }
        if(route.filter==3)docs.sort((x,y)->Long.compare(y.opened,x.opened));
        java.util.HashMap<Long,String> goals=new java.util.HashMap<>();
        for(Workspace.Task t:db.tasks())goals.put(t.id,t.goalName+" "+t.title);
        Runnable redraw=()->{
            result.removeAllViews();
            List<Workspace.Doc> pinned=new ArrayList<>(),others=new ArrayList<>();
            for(Workspace.Doc d:docs){
                if(route.filter==3&&d.opened==0||route.filter==4&&!d.pinned)continue;
                if(!matches(d.label()+" "+d.note+" "+goals.getOrDefault(d.task,""),route.query))continue;
                if(d.kind.equals("delivery")){if(route.filter!=2)pinned.add(d);}
                else if(route.filter!=1)others.add(d);
            }
            if(route.filter==3){
                pinned.addAll(others);pinned.sort((x,y)->Long.compare(y.opened,x.opened));
                display(result,pinned,"最近使用");others.clear();
            }else{
                display(result,pinned,"交付记录");
                display(result,others,route.filter==5?"已移出":"个人资料");
            }
            if(pinned.isEmpty()&&others.isEmpty()){
                empty(result,R.drawable.ic_library,docs.isEmpty()?"把资料带进工作":"没有匹配的资料",
                        docs.isEmpty()?"选择文件导入，或把助手回复保存为资料。每个版本都能单独打开。":"试试其他关键词或筛选。");
            }
            gap(result,18);add(result,pair(soft("文件夹",()->a.push("folders",0)),action("导入文件",a.files::choose)));
            gap(result,8);add(result,small("文本、Markdown、CSV 和 TSV 最多 256 KiB。图片、PDF 和 Office 原件最多 50 MiB，XLSX 预览上限为 16 MiB。"));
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
                    d.label(),(d.pinned?"已置顶 · ":"")+state+" · "+timestamp(d.opened!=0?d.opened:d.created),()->a.read(d.id));
        }
    }
    private String state(Workspace.Doc d) {
        if(d.kind.equals("import"))return "个人资料";
        if(d.kind.equals("copy"))return "资料副本";
        Workspace.Task t=db.task(d.task);
        if(t.accepted==d.id)return "已确认版";
        if(t.delivery==d.id&&Rules.REVIEW.equals(t.status))return "待确认";
        return "历史版本";
    }
    void read(long id){
        Workspace.Doc d=db.doc(id);String state=state(d);
        Workspace.Task t=d.task>0?db.task(d.task):null;
        if(t!=null&&t.delivery==id)WorkNotices.dismiss(a,t.id);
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
        boolean source=a.route().filter==1;
        String ext=OfficeFiles.extension(d.name);
        boolean table=ext.equals("csv")||ext.equals("tsv")||d.format.equals("xlsx");
        boolean image=d.format.equals("image")||d.format.startsWith("pdf");
        if(Assistant.canRead(d)){
            String hint=source?"切换到阅读视图":image?"查看提取文字":"查看原文";
            add(paper,link(hint,()->{a.route().filter=source?0:1;a.refresh();}));
        }
        if(!source&&table){
            LinearLayout grid=add(paper,col());
            a.files.table(grid,d,0,0);
            if(!d.seen)markWhenVisible(grid,id);
        }else if(!source&&image){
            a.files.page(add(paper,col()),d,0,1f);
        }else{
            if(d.format.equals("docx")||d.format.equals("pptx"))add(paper,hint("当前为文字预览。完整排版可导出原始文件查看。"));
            boolean markdown=!source&&(ext.equals("md")||d.task>0||d.format.equals("pptx"));
            String content=d.body;
            int items=markdown&&d.kind.equals("delivery")?WritingReview.checklistStart(content):-1;
            boolean checklist=items>=0;
            CharSequence plain=markdown?RichText.render(checklist?content.substring(0,items):content,this):content;
            TextView body=add(paper,text(plain,16,ink,false));body.setLineSpacing(dp(4),1.27f);body.setTextIsSelectable(true);
            if(!d.seen)markWhenVisible(body,id);
            if(checklist)steps(paper,id,content.substring(items+1).split("\\n"));
        }
        if(d.seen)db.read(d.id);
        if(t!=null){gap(p,10);add(p,link("查看关联工作",()->a.task(t.id)));}
        if(t!=null&&t.delivery==id&&t.status.equals(Rules.REVIEW)){
            footer(pair(soft("要求修改",()->revision(d,t)),action("确认此版本",()->confirm(d,t))));
        }else if(Assistant.canRead(d))footer(pair(soft("带入对话",()->reference(d)),action("边读边问",()->a.push("study",d.id))));
        else footer(soft("导出原件",()->a.files.save(d,"original")));

    }
    private void steps(LinearLayout parent,long version,String[] items){
        gap(parent,6);add(parent,small("勾选状态只记在本机，不改变成果正文或验收结果。"));
        for(int i=0;i<items.length;i++){
            String key="checked."+version+"."+i;
            android.widget.CheckBox box=add(parent,new android.widget.CheckBox(a));
            box.setTag(key);box.setText(RichText.render(items[i].substring(6),this));
            box.setContentDescription("跟进事项 "+(i+1)+"，"+box.getText());
            box.setTextSize(16);box.setTextColor(ink);box.setMinHeight(dp(48));
            box.setButtonTintList(android.content.res.ColorStateList.valueOf(violet));
            box.setChecked(a.local.getBoolean(key,false));
            box.setOnCheckedChangeListener((button,checked)->a.local.edit().putBoolean(key,checked).apply());
        }
    }

    private void markWhenVisible(View body,long id){
        android.view.ViewTreeObserver observer=body.getViewTreeObserver();
        android.view.ViewTreeObserver.OnPreDrawListener check=new android.view.ViewTreeObserver.OnPreDrawListener(){
            @Override public boolean onPreDraw(){
                android.graphics.Rect shown=new android.graphics.Rect();
                int minimum=body instanceof TextView?((TextView)body).getLineHeight():dp(45);
                if(body.isShown()&&body.getHeight()>0&&body.getGlobalVisibleRect(shown)
                        &&shown.height()>=Math.min(body.getHeight(),minimum)){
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
        a.confirm("确认成果 v"+d.version+"？",d.name+"\n\n本次验收会固定 v"+d.version+"，并结束这项工作和关联提醒。"+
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
        if(!t.example){
            LinearLayout status=add(p,col()),voice=add(p,row());
            VoiceInput.Binding binding=a.voice.new Binding(note,status,500);
            grow(voice,small("语音补充修改意见"));
            fit(voice,link("导入录音",binding::choose));add(voice,binding.microphone(),48,48);
            add(p,action("让助手修改并生成新版",()->{
                if(a.voice.busy())throw new IllegalArgumentException("请先完成录音");
                Assistant.work(a,t,"revision",Rules.required(note.getText().toString(),500));
            }));gap(p,10);
        }
        if(!d.body.contains("负责人"))add(p,soft("加一列负责人",()->{note.setText("加一列负责人");note.setSelection(note.length());}));
        gap(p,12);
        add(p,action("预览修改",()->{
            if(a.voice.busy())throw new IllegalArgumentException("请先完成录音");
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
        if(Assistant.canRead(d)){
            option(g,R.drawable.ic_chat,"带入对话","固定 v"+d.version+"，发送前可移除",()->reference(d));
            option(g,R.drawable.ic_layers,"边读边问","在阅读页里追问，可选定一段文字",()->a.push("study",d.id));
        }else add(p,hint("没有可用的文字层。可手动粘贴文字提问，原件保留在本机。"));
        if(d.task>0)option(g,R.drawable.ic_layers,"版本记录",null,()->versions(d));
        if(d.path.isEmpty()&&db.latest(d)&&(d.task==0||Rules.DONE.equals(db.task(d.task).status))){
            option(g,R.drawable.ic_copy,"另存资料副本","创建独立的下一个版本",()->{
                LinearLayout f=a.sheet("另存资料副本");
                add(f,hint("本次只更新资料库。原件和正式交付记录保持不变。"));gap(f,10);
                EditText body=add(f,field("副本正文",d.body,Rules.MAX_DOCUMENT,12));gap(f,10);
                add(f,action("保存副本 v"+(d.version+1),()->a.read(db.copy(d.id,body.getText().toString()))));
            });
        }
        option(g,R.drawable.ic_pin,d.pinned?"取消置顶":"置顶这份资料","固定 v"+d.version,()->{
            a.personal.pin("documents",d.id,!d.pinned);a.closeSheet();a.refresh();
        });
        option(g,R.drawable.ic_download,"导出文件与格式",Assistant.canRead(d)?"Word、Excel、演示、PDF、图片等":"仅支持原始文件",()->a.files.exportOptions(d));
        if(Assistant.canRead(d))option(g,R.drawable.ic_download,"导出为文本","仅包含本版可读正文",()->a.files.save(d,"txt"));
        if(!d.kind.equals("delivery")){
            option(g,R.drawable.ic_x,d.hidden?"恢复到资料库":"从资料库移出","不删除版本和已有引用",()->a.confirm("调整资料可见性？",
                    "文件和原工作保持不变，移出后可在「已移出」中找回。","确定",()->{
                        db.db().execSQL("UPDATE documents SET hidden=? WHERE id=?",new Object[]{d.hidden?0:1,d.id});
                        a.closeSheet();a.back();
                    }));
        }
    }
}
