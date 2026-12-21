package cn.athena.mobile;

import android.view.Gravity;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.List;

/** Conversations are private to the installation. The local helper never submits a remote prompt. */
final class ChatPages extends Ui {
    ChatPages(MainActivity a){super(a);}

    void room(long id){
        Workspace.Chat chat=db.chat(id);
        top(chat.name,"本机助手 · 离线规则");
        topIcon(R.drawable.ic_menu,"切换对话",()->chats(chat.id));
        topIcon(R.drawable.ic_edit,"新建对话",this::createChat);profile();
        LinearLayout p=a.body;
        MainActivity.Route route=a.route();
        int count=40+route.filter*40;
        List<Workspace.Line> lines=db.messages(id,count+1);
        if(lines.isEmpty())welcome(p,chat);
        else{
            if(lines.size()>count){
                lines.remove(0);
                add(p,link("查看更早的消息",()->{
                    int old=p.getHeight();
                    route.filter++;a.render();
                    android.widget.ScrollView list=a.scroller;
                    list.post(()->{if(list==a.scroller)list.scrollTo(0,Math.max(0,a.body.getHeight()-old));});
                }));
            }else{
                TextView notice=add(p,small("仅保存到本机 · 未接入在线模型"));
                notice.setGravity(Gravity.CENTER);
            }
            for(Workspace.Line line:lines)bubble(p,line,id);
        }
        composer(chat);
    }
    private void welcome(LinearLayout p,Workspace.Chat chat){
        LinearLayout intro=add(p,pad(col(),0,18,0,18));intro.setGravity(Gravity.CENTER_HORIZONTAL);
        add(intro,new Artwork(a,true,dark),144,105);
        gap(intro,6);TextView h=add(intro,text("想先记下什么？",23,ink,true));h.setGravity(Gravity.CENTER);
        gap(intro,8);TextView b=add(intro,small("这台设备上可以查待办、拆清单和交办工作。"));
        b.setGravity(Gravity.CENTER);
        LinearLayout choices=add(p,group());
        option(choices,R.drawable.ic_checklist,"看看我的待办","汇总本机待处理工作",()->prompt(chat,"待办"));
        option(choices,R.drawable.ic_list,"把几件事整理成清单","试试分行输入",()->prompt(chat,"整理：核对需求\n准备方案\n安排回访"));
        option(choices,R.drawable.ic_work,"交办一项工作","从当前草稿开始",()->toWork(chat.id));
        gap(p,12);add(p,hint("未接入在线模型。普通消息会保存在这段对话里，资料只保留版本引用。"));
    }
    private void prompt(Workspace.Chat chat,String text){
        Workspace.Chat fresh=db.chat(chat.id);
        Runnable use=()->{db.draft(fresh.id,text,fresh.ref);a.render();};
        if(fresh.draft.trim().isEmpty())use.run();
        else a.confirm("替换当前草稿？","示例文字会填入输入框，可以编辑后再发送。","替换草稿",use);
    }
    private void bubble(LinearLayout p,Workspace.Line line,long chat){
        boolean user="user".equals(line.role);
        gap(p,17);
        LinearLayout wrap=add(p,pad(col(),user?34:0,0,user?0:18,0));
        wrap.setGravity(user?Gravity.END:Gravity.START);
        if(!user){
            LinearLayout label=fit(wrap,row());add(label,new Artwork(a,false,dark),22,22);gap(label,6);
            fit(label,text("Athena · 本机",12,muted,true));gap(wrap,6);
        }
        LinearLayout bubble=fit(wrap,pad(col(),14,11,14,11));bubble.setBackground(round(user?accent:card,17,user?0:this.line));
        TextView message=add(bubble,text(line.text,16,ink,false));
        message.setLineSpacing(dp(2),1.2f);message.setTextIsSelectable(true);
        if(line.doc!=0||line.task!=0){
            LinearLayout links=add(wrap,col());
            if(line.doc!=0){
                gap(links,6);Workspace.Doc d=db.doc(line.doc);
                LinearLayout doc=add(links,group());
                option(doc,R.drawable.ic_doc,d.label(),"查看引用的固定版本",()->a.read(d.id));
            }
            if(line.task!=0){
                Workspace.Task task=db.task(line.task);
                fit(links,link("查看工作  ·  "+task.label(),()->a.task(task.id)));
            }
        }
        if(user&&line.task==0)fit(wrap,link("转为工作",()->a.createTask(line.text,chat,line.doc,false)));
    }
    private void composer(Workspace.Chat chat){
        LinearLayout block=col();
        if(chat.ref>0){
            Workspace.Doc ref=db.doc(chat.ref);
            LinearLayout card=add(block,pad(row(),12,0,0,0));card.setBackground(round(light,12,0));
            add(card,glyph(R.drawable.ic_doc,violet),18,18);gap(card,8);
            grow(card,tap(limit(text(ref.label(),13,violet,true),2),null,()->a.read(ref.id)));
            add(card,icon(R.drawable.ic_x,secondary,"移除引用",()->{
                db.draft(chat.id,db.chat(chat.id).draft,0);a.refresh();
            }),48,48);gap(block,8);
        }
        LinearLayout row=add(block,row());
        add(row,icon(R.drawable.ic_plus,secondary,"添加资料或交办工作",()->more(chat.id)),48,48);
        EditText edit=grow(row,field("发消息，或输入「待办」",chat.draft,8000,5));
        edit.setMinLines(1);edit.setGravity(Gravity.START|Gravity.CENTER_VERTICAL);
        edit.setImeOptions(EditorInfo.IME_FLAG_NO_EXTRACT_UI|EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        gap(row,7);
        View send=add(row,icon(R.drawable.ic_send,whiteOn,"发送",()->{
            String raw=edit.getText().toString();
            db.send(chat.id,raw.trim().isEmpty()&&chat.ref!=0?"记录这份资料":raw,chat.ref);
            a.route().scroll=0;a.render();
        }),48,48);
        send.setBackground(round(primary,24,0));
        Runnable enable=()->{
            boolean on=chat.ref!=0||!edit.getText().toString().trim().isEmpty();
            send.setEnabled(on);send.setAlpha(on?1:.45f);
        };
        watch(edit,s->{a.guard(()->db.draft(chat.id,s,chat.ref));enable.run();});enable.run();
        footer(block);
    }
    private void toWork(long id){
        Workspace.Chat chat=db.chat(id);a.createTask(chat.draft,id,chat.ref,true);
    }
    private void more(long id){
        LinearLayout p=a.sheet("添加到对话");
        LinearLayout list=add(p,group());
        option(list,R.drawable.ic_work,"交办一项工作","用当前草稿新建工作",()->toWork(id));
        option(list,R.drawable.ic_library,"引用一份资料","只保存对所选版本的引用",()->{
            LinearLayout content=a.sheet("选择资料版本");
            LinearLayout docs=add(content,group());
            List<Workspace.Doc> all=db.documents(0);
            for(Workspace.Doc d:all)option(docs,R.drawable.ic_doc,d.label(),timestamp(d.created),()->{
                Workspace.Chat chat=db.chat(id);db.draft(id,chat.draft,d.id);a.closeSheet();a.refresh();
            });
            if(all.isEmpty())option(docs,R.drawable.ic_upload,"去资料页导入文本","草稿会保留在本机",()->a.tab("library"));
        });
        option(list,R.drawable.ic_bell,"查看提醒","管理本机工作提醒",()->a.push("reminders",0));
    }
    private void chats(long active){
        LinearLayout p=a.sheet("切换对话");
        add(p,soft("新建对话",this::createChat));gap(p,12);
        EditText search=add(p,field("搜索标题、草稿或最近消息","",100,1));gap(p,12);
        LinearLayout list=add(p,group());List<Workspace.Chat> items=db.chats();
        Runnable display=()->{
            list.removeAllViews();
            for(Workspace.Chat c:items){
                if(!matches(c.name+" "+c.last+" "+c.draft,search.getText().toString()))continue;
                String preview=!c.draft.isEmpty()?"草稿 · "+c.draft:c.ref>0?"草稿 · 已引用资料":c.last;
                if(preview.length()>50)preview=preview.substring(0,50)+"…";
                option(list,c.id==active?R.drawable.ic_check:R.drawable.ic_chat,c.name,preview,()->a.thread(c.id));
            }
            if(list.getChildCount()==0)option(list,R.drawable.ic_search,"没有匹配的对话",null,null);
        };
        watch(search,s->display.run());display.run();
    }
    private void createChat(){
        LinearLayout p=a.sheet("新建对话");
        add(p,small("独立保存这段对话和草稿。所有对话共用本机工作与资料。"));gap(p,10);
        EditText name=add(p,field("对话名称","",80,1));gap(p,14);
        add(p,action("创建对话",()->a.thread(db.newChat(name.getText().toString()))));
    }
}
