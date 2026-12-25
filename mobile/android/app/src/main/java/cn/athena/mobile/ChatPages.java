package cn.athena.mobile;

import android.view.Gravity;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.time.LocalTime;

final class ChatPages extends Ui {
    static final String SUMMARY="根据本旁聊最近的内容，写一份可以发到主聊的简短摘要。分成已确认事项、尚待决定、下一步。只写有依据的信息，不自动发送。";
    private static final java.util.regex.Pattern SEND_TO_MAIN=java.util.regex.Pattern.compile(
            "^(?:请|请帮我|帮我)?(?:把|将)?(?:这段|当前|本次|这里的)?(?:旁聊|对话|进展|内容)?(?:汇总|总结|同步|发)(?:一下)?到主聊[。！!]*$");
    ChatPages(MainActivity a){super(a);}

    void room(long id){
        Workspace.Chat thread=db.chat(id);
        Models.Route model=a.models.current();
        boolean compare=compare(id);
        LinearLayout top=top(id==1?a.local.getString("assistantName","Athena"):thread.name,
            compare?"旁聊对照 · 独立上下文":model.online()?model.name+" · "+model.state:"仅此设备 · 本机模型");
        if(id>1)tap(top.getChildAt(1),"旁聊设置与汇总",()->chatOptions(thread));
        topIcon(R.drawable.ic_search,"全局搜索",()->a.push("search",0));
        topIcon(R.drawable.ic_menu,"切换对话",()->chats(id));profile();
        LinearLayout p=a.body;
        if(id!=1){
            LinearLayout actions=add(p,row());
            grow(actions,link("回到主聊",()->a.thread(1)));
            grow(actions,link("汇总到主聊",()->share(id)));
            add(actions,icon(R.drawable.ic_more,muted,"对话设置",()->chatOptions(thread)),48,48);
        }
        MainActivity.Route route=a.route();
        int count=40+route.filter*40;
        List<Workspace.Line> lines=db.messages(id,count+1);
        if(lines.isEmpty())welcome(p,thread,compare);
        else{
            if(lines.size()>count){
                lines.remove(0);
                add(p,link("查看更早的消息",()->{
                    int old=p.getHeight();
                    route.filter++;a.render();
                    android.widget.ScrollView list=a.scroller;
                    list.post(()->{if(list==a.scroller)list.scrollTo(0,Math.max(0,a.body.getHeight()-old));});
                }));
            }
            for(Workspace.Line line:lines)bubble(p,line,id);
        }
        composer(thread);
    }
    static String studyKey(long chat,long doc){return "study:"+chat+":"+doc;}
    void study(long doc){
        Workspace.Doc d=db.doc(doc);
        long thread=a.selectedChat;
        top("边读边问",d.label());
        topIcon(R.drawable.ic_chat,"打开所在对话",()->a.thread(thread));
        if(!Assistant.canRead(d)){add(a.body,hint("此文件没有可用的文字层。"));return;}
        String key=studyKey(thread,doc);
        MainActivity.Route route=a.route();
        Workspace.Editor editor=db.editor(key);
        if(editor!=null&&route.query.isEmpty()&&d.body.contains(editor.heading))route.query=editor.heading;
        boolean wide=a.getResources().getConfiguration().screenWidthDp>=650;
        LinearLayout area=add(a.body,wide?row():col());
        area.setGravity(Gravity.TOP);
        LinearLayout paper=wide?grow(area,panel()):add(area,panel());
        add(paper,limit(text(d.label(),16,ink,true),2));gap(paper,8);
        android.widget.ScrollView page=add(paper,new android.widget.ScrollView(a),FULL,wide?410:174);
        TextView source=text(d.body,15,secondary,false);source.setTextIsSelectable(true);source.setLineSpacing(dp(3),1.2f);
        page.addView(source);
        page.post(()->page.scrollTo(0,route.filter));
        page.setOnScrollChangeListener((v,x,y,oldX,oldY)->route.filter=y);
        LinearLayout command=add(paper,row());
        grow(command,link("引用选段",()->{
            int left=Math.min(source.getSelectionStart(),source.getSelectionEnd()),right=Math.max(source.getSelectionStart(),source.getSelectionEnd());
            if(left<0||right<=left){a.toast("请先长按原文选一段文字");return;}
            if(right-left>1600)throw new IllegalArgumentException("请选取不超过 1600 字的段落");
            String part=d.body.substring(left,right);
            if(part.trim().isEmpty())throw new IllegalArgumentException("所选段落没有文字");
            studyScope(key,part);
        }));
        grow(command,link("回到原件",()->a.read(doc)));
        gap(area,12);
        LinearLayout answers=wide?grow(area,col()):add(area,col());
        add(answers,small("对话 · "+db.chat(thread).name+"  /  固定 v"+d.version));
        List<Workspace.Line> lines=db.questions(thread,doc);
        if(lines.isEmpty()){
            gap(answers,9);add(answers,hint("长按原文可只问选中的段落。这里的问答保留在当前对话，原对话草稿不变。"));
        }
        for(Workspace.Line line:lines){
            gap(answers,10);boolean user=line.role.equals("user");
            add(answers,text(user?"我":line.model,12,muted,true));gap(answers,5);
            Assistant.Turn active=Assistant.active();
            boolean live=line.role.equals("stream")&&active!=null&&active.reply==line.id;
            String value=live?(active.text.isEmpty()?active.stage:active.text):line.text;
            TextView answer=add(answers,text(user?value:RichText.render(value,this),15,ink,false));
            answer.setTextIsSelectable(true);
            if(live)answer.setTag("live-"+line.id);
            if(line.role.matches("stopped|interrupted"))add(answers,small(line.analysis.isEmpty()?"本轮中断":line.analysis));
        }
        LinearLayout compose=col();
        if(!route.query.isEmpty()){
            LinearLayout focus=add(compose,row());grow(focus,limit(small("仅问选段 · "+route.query),2));
            add(focus,icon(R.drawable.ic_x,secondary,"清除选段",()->studyScope(key,"")),48,48);
        }
        EditText input=add(compose,field("对这份资料提问",editor==null||editor.body==null?"":editor.body,4000,4));
        input.setTag("composer");input.setMinLines(1);
        watch(input,value->a.guard(()->db.saveEditor(key,route.query,value)));
        LinearLayout status=add(compose,col());
        VoiceInput.Binding binding=a.voice.new Binding(input,status,4000);
        LinearLayout actions=add(compose,row());
        add(actions,binding.microphone(),48,48);
        grow(actions,limit(small(a.models.current().label()),1));
        boolean processing=Assistant.inChat(thread);
        fit(actions,link(processing?"停止生成":"发送问题",()->{
            if(processing){Assistant.stop();return;}
            if(a.voice.busy()){a.toast("请先完成语音输入");return;}
            Assistant.ask(a,thread,input.getText().toString(),doc,0,"study");
        }));
        footer(compose);
    }
    private void studyScope(String key,String value){
        EditText field=a.footer.findViewWithTag("composer");
        db.saveEditor(key,value,field==null?"":field.getText().toString());
        a.route().query=value;a.refresh();
    }
    private boolean compare(long id){return a.local.getBoolean("compare."+id,false);}
    private void welcome(LinearLayout p,Workspace.Chat chat,boolean compare){
        int hour=LocalTime.now().getHour();
        LinearLayout intro=add(p,pad(col(),0,14,0,21));intro.setGravity(Gravity.CENTER_HORIZONTAL);
        add(intro,new Artwork(a,true,dark),172,115);
        gap(intro,13);
        String user=a.local.getString("displayName","").trim();
        String greeting=hour<5?"夜深了":hour<11?"早上好":hour<14?"中午好":hour<18?"下午好":"晚上好";
        String title=compare?"看看两种回答":greeting+(user.isEmpty()?"":"，"+user);
        TextView h=add(intro,text(title,26,ink,true));h.setGravity(Gravity.CENTER);
        gap(intro,9);
        TextView b=add(intro,para(compare?"同一个问题，分别用原生模式和智能协作回答。":"想法、问题，或一件想推进的事。"));
        b.setGravity(Gravity.CENTER);
        if(compare){add(p,hint("每次发送会请求两次模型。仅使用这次问题和主动引用的资料，每份回答都可单独查看。"));return;}
        LinearLayout choices=add(p,group());
        option(choices,R.drawable.ic_spark,"帮我起草一封邮件","写作与润色",()->prompt(chat,"帮我写一封简短的会议邀请邮件，说明会议目的和会前准备。"));
        option(choices,R.drawable.ic_checklist,"看看我的待办",db.pending()==0?"查看工作进展":db.pending()+" 项需要你处理",()->prompt(chat,"待办"));
        option(choices,R.drawable.ic_work,"交办一项工作","从要求、计划到交付",()->toWork(chat.id));
        gap(p,10);
        LinearLayout extras=add(p,row());
        grow(extras,link("新建旁聊",this::createChat));grow(extras,link("定时任务",()->a.push("schedules",0)));
    }
    private void prompt(Workspace.Chat chat,String text){
        Workspace.Chat fresh=db.chat(chat.id);
        Runnable use=()->{db.draft(fresh.id,text,fresh.ref);a.render();};
        if(fresh.draft.trim().isEmpty())use.run();
        else a.confirm("替换当前草稿？","示例文字会填入输入框，可以编辑后再发送。","替换草稿",use);
    }
    private void bubble(LinearLayout p,Workspace.Line line,long chat){
        boolean user="user".equals(line.role),live=line.role.equals("stream");
        boolean assistant=line.role.equals("assistant"),error=line.role.equals("interrupted")||line.role.equals("stopped");
        gap(p,16);
        LinearLayout wrap=add(p,pad(col(),user?33:0,0,user?0:6,0));
        wrap.setTag("message-"+line.id);
        wrap.setGravity(user?Gravity.END:Gravity.START);
        if(!user){
            LinearLayout label=fit(wrap,row());add(label,new Artwork(a,false,dark),24,24);gap(label,6);
            String model=line.model.isEmpty()?"本机":line.model;
            fit(label,text(a.local.getString("assistantName","Athena")+" · "+model,12,muted,true));gap(wrap,7);
        }
        LinearLayout bubble=fit(wrap,pad(col(),user?14:2,user?11:0,user?14:2,user?11:0));
        if(user)bubble.setBackground(round(accent,18,0));
        Assistant.Turn active=Assistant.active();
        String body=live&&active!=null&&active.reply==line.id?(active.text.isEmpty()?active.stage:active.text):line.text;
        if(body.isEmpty())body=live?"准备回答…":error?"未生成完整回复":"";
        TextView msg=add(bubble,text(assistant?RichText.render(body,this):body,16,ink,false));
        msg.setLineSpacing(dp(3),1.23f);msg.setTextIsSelectable(true);
        if(live)msg.setTag("live-"+line.id);
        if(error){gap(bubble,6);add(bubble,text(line.analysis.isEmpty()?"本轮在上次退出时中断，可重新生成。":line.analysis,13,danger,false));}
        if(assistant&&!line.analysis.isEmpty()){
            add(wrap,link("查看对照与协作记录",()->{
                LinearLayout sheet=a.sheet("本轮记录");add(sheet,para(line.analysis)).setTextIsSelectable(true);
                gap(sheet,10);add(sheet,small(stats(line)));
            }));
        }
        if(line.doc!=0||line.task!=0){
            LinearLayout links=add(wrap,col());
            if(line.doc!=0){
                gap(links,6);Workspace.Doc d=db.doc(line.doc);
                option(add(links,group()),R.drawable.ic_doc,d.label(),"打开固定版本",()->a.read(d.id));
            }
            if(line.task!=0){
                Workspace.Task task=db.task(line.task);
                fit(links,link("查看工作  ·  "+task.label(),()->a.task(task.id)));
            }
        }
        if(line.role.equals("schedule")){
            long rule=a.personal.origin(line.id);
            if(rule!=0&&a.schedules.items.get(rule)!=null)fit(wrap,link("查看定时任务",()->a.push("schedule",rule)));
        }
        if(live)return;
        if(line.task==0&&(user||assistant||error)){
            LinearLayout ops=fit(wrap,row());
            if(user)fit(ops,link("转为工作",()->a.createTask(line.text,chat,line.doc,false)));
            if(assistant){
                fit(ops,link("存入资料",()->saveAs(line)));
                fit(ops,link("编辑后复制",()->editResponse(line)));
            }
            if((error||assistant)&&a.personal.origin(line.id)>0)
                fit(ops,link("重新生成",()->retry(chat,line)));
            add(ops,icon(R.drawable.ic_more,muted,"消息操作",()->messageOptions(chat,line)),48,48);
            long goal=a.local.getLong("goal-chat."+chat,0);
            if(assistant&&goal>0)fit(wrap,link("采纳建议",()->a.people.adopt(goal,line.text)));
            if(assistant&&chat>1&&a.personal.origin(line.id)>0&&SUMMARY.equals(a.personal.line(a.personal.origin(line.id)).text))
                fit(wrap,link("核对并汇总到主聊",()->share(chat,line.text,0)));
        }
    }
    private static String stats(Workspace.Line l){
        return l.model+"   "+l.elapsed+" ms"+(l.tokens>0?"   "+l.tokens+" tokens":"");
    }
    private void retry(long chat,Workspace.Line reply){
        long id=a.personal.origin(reply.id);
        Workspace.Line q=a.personal.line(id);
        Assistant.ask(a,chat,q.text,q.doc,id,compare(chat)?"compare":"");
    }
    private void saveAs(Workspace.Line line){
        LinearLayout p=a.sheet("保存为 Markdown");
        add(p,small("资料名称"));gap(p,8);
        EditText name=add(p,field("名称",Rules.title(Assistant.clip(line.text,130))+".md",120,1));gap(p,16);
        add(p,action("保存并查看",()->a.read(db.importText(name.getText().toString(),line.text))));
    }
    private void editResponse(Workspace.Line reply){
        LinearLayout p=a.sheet("编辑后复制");
        add(p,small("在临时副本中修改。原回复和资料不会改变，关闭后不保存编辑。"));
        long origin=a.personal.origin(reply.id);
        if(origin!=0){
            Workspace.Line question=a.personal.line(origin);
            section(p,"当时的提问");
            TextView original=add(p,hint(question.text));original.setTextIsSelectable(true);
            if(question.doc!=0&&!question.text.startsWith("〔选段〕")){
                Workspace.Doc doc=db.doc(question.doc);
                if(Assistant.canRead(doc)){
                    gap(p,10);add(p,small(doc.label()+" · 引用版本"));
                    EditText keyword=add(p,field("在原文中查找","",100,1));
                    TextView result=add(p,hint(""));result.setTextIsSelectable(true);
                    java.util.function.Consumer<String> show=word->{
                        int found=word.isEmpty()?0:doc.body.indexOf(word);
                        if(found<0){result.setText("此版本没有匹配文字");return;}
                        int pos=Math.max(0,found-80);
                        if(pos>0&&Character.isLowSurrogate(doc.body.charAt(pos)))pos--;
                        String part=Assistant.clip(doc.body.substring(pos),300);
                        android.text.SpannableString spans=new android.text.SpannableString(part);
                        if(!word.isEmpty())spans.setSpan(new android.text.style.BackgroundColorSpan(accent),
                                found-pos,found-pos+word.length(),android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                        result.setText(spans);
                    };
                    watch(keyword,show);show.accept("");
                }
            }
        }
        section(p,"可编辑的副本");
        EditText draft=add(p,field("编辑回复",reply.text,64000,10));
        gap(p,10);add(p,action("复制编辑稿",()->{
            String text=draft.getText().toString();Rules.required(text,64000);
            a.getSystemService(android.content.ClipboardManager.class).setPrimaryClip(
                    android.content.ClipData.newPlainText("Athena",text));
            a.closeSheet();a.toast("已复制编辑稿");
        }));
    }
    private void messageOptions(long chat,Workspace.Line line){
        LinearLayout p=a.sheet("消息操作");
        if(!line.model.isEmpty()){add(p,small(stats(line)));gap(p,9);}
        LinearLayout list=add(p,group());
        if(!line.text.trim().isEmpty()){
            option(list,R.drawable.ic_copy,"复制文字",null,()->{
                a.getSystemService(android.content.ClipboardManager.class).setPrimaryClip(
                    android.content.ClipData.newPlainText("Athena",line.text));a.closeSheet();
            });
            option(list,R.drawable.ic_edit,"带回输入框","发送前可以继续编辑",()->{a.closeSheet();prompt(db.chat(chat),Assistant.clip(line.text,7900));});
            if(!line.role.equals("user"))option(list,R.drawable.ic_work,"转为工作",null,
                    ()->a.createTask(Assistant.clip(line.text,7900),chat,line.doc,false));
            option(list,R.drawable.ic_user,"存为个人记忆","先核对，确认后才会保存",()->a.people.editMemory(null,Assistant.clip(line.text,450)));
            if(chat!=1)option(list,R.drawable.ic_send,"汇总到主聊",null,()->share(chat,line.text,line.doc));
        }
        option(list,R.drawable.ic_x,"删除此条消息",null,()->a.confirm("从当前会话删除？","仅移除此条消息，引用资料和独立工作保持不变。",
                "删除",()->{
                    if(Assistant.inChat(chat))throw new IllegalArgumentException("请先结束本轮回复");
                    a.personal.removeMessage(line.id,chat);a.closeSheet();a.refresh();
                }));
    }
    private void composer(Workspace.Chat chat){
        LinearLayout block=col();
        block.setBackground(round(card,21,line));pad(block,6,3,6,4);
        if(chat.ref>0){
            Workspace.Doc ref=db.doc(chat.ref);
            LinearLayout chip=add(block,pad(row(),12,0,0,0));chip.setBackground(round(light,12,0));
            add(chip,glyph(R.drawable.ic_doc,violet),18,18);gap(chip,8);
            grow(chip,tap(limit(text(ref.label(),13,violet,true),2),null,()->a.read(ref.id)));
            add(chip,icon(R.drawable.ic_x,secondary,"移除引用",()->{
                db.draft(chat.id,db.chat(chat.id).draft,0);a.refresh();
            }),48,48);
        }
        EditText edit=add(block,field("发消息，或输入「待办」",chat.draft,8000,5));
        edit.setTag("composer");
        edit.setBackground(null);pad(edit,11,9,11,6);edit.setMinLines(1);edit.setGravity(Gravity.START|Gravity.CENTER_VERTICAL);
        edit.setImeOptions(EditorInfo.IME_FLAG_NO_EXTRACT_UI|EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        LinearLayout status=add(block,col());
        VoiceInput.Binding binding=a.voice.new Binding(edit,status,8000);
        LinearLayout row=add(block,row());
        add(row,icon(R.drawable.ic_plus,secondary,"添加资料或交办工作",()->more(chat.id,binding)),48,48);
        Models.Route model=a.models.current();
        TextView chooser=grow(row,limit(link(model.label()+" ⌄",a.connections::chooser),1));
        chooser.setTextSize(13);chooser.setGravity(Gravity.START|Gravity.CENTER_VERTICAL);
        add(row,binding.microphone(),48,48);gap(row,5);
        boolean busy=Assistant.inChat(chat.id);
        View send=add(row,icon(busy?R.drawable.ic_stop:R.drawable.ic_send,whiteOn,busy?"停止生成":"发送",()->{
            if(busy){Assistant.stop();return;}
            send(chat.id,edit.getText().toString(),chat.ref);
        }),48,48);
        send.setBackground(round(primary,24,0));
        Runnable enable=()->{
            boolean on=busy||chat.ref!=0||!edit.getText().toString().trim().isEmpty();
            send.setEnabled(on);send.setAlpha(on?1:.45f);
        };
        watch(edit,s->{a.guard(()->db.draft(chat.id,s,chat.ref));enable.run();});enable.run();
        a.footer.setVisibility(View.VISIBLE);add(a.footer,pad(col(),12,3,12,9)).addView(block);
    }
    void send(long id,String raw,long ref){
        if(a.voice.busy()){a.toast("请先完成语音输入");return;}
        if(Assistant.active()!=null){a.toast("请先结束当前回复");return;}
        String question=Rules.required(raw.trim().isEmpty()&&ref>0?"概括资料要点，列出下一步行动。":raw,8000);
        if(compare(id)){Assistant.ask(a,id,question,ref,0,"compare");return;}
        String mode=a.local.getString("mode","smart");
        if(!mode.equals("native")&&a.schedules.fromChat(id,question,ref))return;
        if(ref==0&&!mode.equals("native")){
            if(id!=1&&SEND_TO_MAIN.matcher(question).matches()){
                share(id);return;
            }
            if(question.matches("^(?:看看|查查|查看|我的|看看我的|列出我的)?(?:待办|待处理|还有什么工作)[？?。！!]*$")||
                    question.matches("(?s)^整理[：:].*([；;\\n]).*")){
                db.send(id,question,0);a.thread(id);return;
            }
            if(question.startsWith("记住：")||question.startsWith("记住:")){
                a.people.editMemory(null,question.substring(3));return;
            }
            String assigned=Rules.assignment(question);
            if(assigned!=null){
                a.createTask(assigned,id,0,true);return;
            }
            boolean findFiles=mode.equals("smart")||mode.equals("custom")&&a.local.getBoolean("fileCheck",true);
            if(findFiles&&mentioned(id,question))return;
            if((mode.equals("smart")||a.local.getBoolean("clarify",true))&&question.matches("(帮我|请帮我|请|给我)?(写|做|准备|起草)(一份|一个|个|篇|封)?(方案|报告|计划|邮件|总结)[。！!]?")){
                clarify(id,question);return;
            }
        }
        Assistant.ask(a,id,question,ref,0,"");
    }
    private void mentionedRow(LinearLayout parent,long thread,Workspace.Doc d){
        String label=d.label();
        if(!Assistant.canRead(d)){
            option(parent,R.drawable.ic_doc,label,"没有可读文字 · 仅查看原件",()->a.read(d.id));return;
        }
        if(d.task>0){
            Workspace.Task task=db.task(d.task);
            label+=" · "+(task.accepted==d.id?"已确认版":d.kind.equals("copy")?"资料副本":
                    task.delivery==d.id&&task.status.equals(Rules.REVIEW)?"待确认":"历史版本");
        }
        option(parent,R.drawable.ic_doc,label,timestamp(d.created)+" · 选择后回到草稿",()->{
            Workspace.Chat current=db.chat(thread);
            db.draft(thread,current.draft,d.id);a.closeSheet();a.refresh();
            a.toast("已选定 v"+d.version+"，请核对后发送");
        });
    }
    private boolean mentioned(long id,String question){
        if(!question.matches("(?s).*(打开|总结|概括|分析|根据|参考|阅读|翻译|润色|整理|提取|核对|请看|帮我看|《|「).*"))return false;
        java.util.List<Workspace.Doc> choices=new java.util.ArrayList<>();
        for(Workspace.Doc d:db.documents(0)){
            if(d.name.length()<2||!matches(question,d.name))continue;
            boolean named=d.name.contains(".")||question.contains("《"+d.name+"》")||question.contains("「"+d.name+"」");
            if(named)choices.add(d);
        }
        if(choices.isEmpty())return false;
        LinearLayout p=a.sheet("使用哪份资料？");
        add(p,hint("在资料库里找到了你提到的文件。选定版本后会带回草稿，核对后才会发送。"));
        gap(p,12);LinearLayout group=add(p,group());
        for(Workspace.Doc d:choices)mentionedRow(group,id,d);
        gap(p,12);add(p,soft("只发送文字",()->Assistant.ask(a,id,question,0,0,"")));
        return true;
    }
    private void clarify(long id,String q){
        LinearLayout p=a.sheet("补充一点背景");
        add(p,para("这份内容给谁看？最希望解决什么问题？"));gap(p,12);
        EditText extra=add(p,field("读者、主题或已有事实","",1000,5));gap(p,14);
        add(p,action("补充并继续",()->Assistant.ask(a,id,q+"\n"+Rules.required(extra.getText().toString(),1000),0,0,"")));
        add(p,link("暂时不知道",()->Assistant.ask(a,id,q+"\n请先列出已有信息与需要补充的事实。",0,0,"")));
        add(p,link("先给一版",()->Assistant.ask(a,id,q+"\n先写一个通用草稿，未知事实请留空。",0,0,"")));
    }
    private void toWork(long id){Workspace.Chat chat=db.chat(id);a.createTask(chat.draft,id,chat.ref,true);}
    private void more(long id,VoiceInput.Binding binding){
        LinearLayout p=a.sheet("添加到对话");
        LinearLayout list=add(p,group());
        option(list,R.drawable.ic_work,"交办一项工作","用当前草稿新建工作",()->toWork(id));
        option(list,R.drawable.ic_library,"引用一份资料","接下来的一条消息会使用选定版本",()->chooseRef(id));
        option(list,R.drawable.ic_upload,"从手机选文件","预览后可带入对话",()->{a.closeSheet();a.files.choose();});
        option(list,R.drawable.ic_mic,"导入录音","本机转写，最长 120 秒",()->{a.closeSheet();binding.choose();});
        option(list,R.drawable.ic_mic,"语音输入设置",LocalSpeech.label(a),a.voice::settings);
        option(list,R.drawable.ic_clock,"定时任务","提醒、日报与运行记录",()->a.push("schedules",0));
        option(list,R.drawable.ic_spark,"助手模式",ModelPages.mode(a),()->a.push("mode",0));
        if("custom".equals(a.local.getString("mode","smart"))&&a.local.getBoolean("team",false))
            option(list,R.drawable.ic_layers,a.models.current().online()?"并行分析当前草稿":"多角度分析当前草稿",a.models.current().online()?"在线并行 · 两次分析加一次汇总":"本机依次分析行动方案、风险，再汇总",()->{
                Workspace.Chat c=db.chat(id);Assistant.ask(a,id,c.draft,c.ref,0,"parallel");
            });
    }
    private void chooseRef(long id){
        LinearLayout content=a.sheet("选择资料版本");
        LinearLayout docs=add(content,group());
        List<Workspace.Doc> all=db.documents(0);
        for(Workspace.Doc d:all)mentionedRow(docs,id,d);
        if(all.isEmpty())option(docs,R.drawable.ic_upload,"导入手机文件","草稿会保留在本机",()->{a.closeSheet();a.files.choose();});
    }
    private void chats(long active){
        LinearLayout p=a.sheet("主聊与旁聊");
        add(p,soft("新建旁聊",this::createChat));gap(p,12);
        EditText search=add(p,field("搜索标题、草稿或最近消息","",100,1));gap(p,12);
        LinearLayout list=add(p,group());List<Workspace.Chat> items=db.chats();
        Runnable display=()->{
            list.removeAllViews();
            for(Workspace.Chat c:items){
                if(!matches(c.name+" "+c.last+" "+c.draft,search.getText().toString()))continue;
                String preview=!c.draft.isEmpty()?"草稿 · "+c.draft:c.ref>0?"草稿 · 已引用资料":c.last;
                if(preview.length()>50)preview=preview.substring(0,50)+"…";
                option(list,c.id==active?R.drawable.ic_check:c.pinned?R.drawable.ic_pin:R.drawable.ic_chat,c.name,preview,()->a.thread(c.id));
            }
            if(list.getChildCount()==0)option(list,R.drawable.ic_search,"没有匹配的对话",null,null);
        };
        watch(search,s->display.run());display.run();
        gap(p,10);add(p,link("全局搜索",()->a.push("search",0)));
    }
    private void createChat(){
        LinearLayout p=a.sheet("新建旁聊");
        add(p,small("每个旁聊单独保存上下文。需要同步进展时，可以选取摘要和指定版本发到主聊。"));gap(p,10);
        EditText name=add(p,field("对话名称","",80,1));gap(p,14);
        add(p,action("创建旁聊",()->a.thread(db.newChat(name.getText().toString().trim().isEmpty()?"新旁聊 · "+timestamp(System.currentTimeMillis()):name.getText().toString()))));
    }
    private void chatOptions(Workspace.Chat t){
        LinearLayout p=a.sheet("对话设置");
        add(p,pair(soft("回到主聊",()->a.thread(1)),action("汇总到主聊",()->share(t.id))));gap(p,12);
        EditText name=add(p,field("对话名称",t.name,80,1));gap(p,10);
        add(p,action("保存名称",()->{a.personal.renameChat(t.id,name.getText().toString());a.closeSheet();a.refresh();}));
        add(p,link(t.pinned?"取消置顶":"置顶旁聊",()->{a.personal.pin("threads",t.id,!t.pinned);a.closeSheet();a.refresh();}));
        add(p,link("并排查看主聊",()->{
            LinearLayout both=a.sheet("主聊与旁聊");
            LinearLayout cols=add(both,row());cols.setGravity(Gravity.TOP);
            for(long id:new long[]{1,t.id}){
                LinearLayout list=grow(cols,pad(col(),5,0,5,6));
                add(list,limit(title(db.chat(id).name),2));gap(list,10);
                List<Workspace.Line> lines=db.messages(id,8);
                for(Workspace.Line line:lines){add(list,hint(line.text));gap(list,8);}
                add(list,link("继续对话",()->a.thread(id)));
            }
        }));
    }
    private void share(long id){
        List<Workspace.Line> lines=db.messages(id,30);
        String candidate="";long doc=0;
        for(int i=lines.size()-1;i>=0;i--){
            Workspace.Line line=lines.get(i);
            if(doc==0&&line.doc>0)doc=line.doc;
            if(candidate.isEmpty()&&(line.role.equals("assistant")||line.role.equals("local")))candidate=line.text;
        }
        share(id,candidate,doc);
    }
    private void share(long id,String content,long doc){
        LinearLayout p=a.sheet("汇总到主聊");
        add(p,small("只发送你核对的文字和选定版本。旁聊本身不会合并。"));gap(p,10);
        EditText body=add(p,field("本次进展和下一步",Assistant.clip(content,7900),8000,8));
        Set<Long> selected=new java.util.LinkedHashSet<>(),offered=new HashSet<>();
        if(doc>0)selected.add(doc);
        if(!db.messages(id,1).isEmpty()&&!compare(id)){
            add(p,link("让助手先写摘要",()->{
                Runnable summarize=()->Assistant.ask(a,id,SUMMARY,0,0,"summary");
                if(!body.getText().toString().equals(Assistant.clip(content,7900)))
                    a.confirm("重新起草摘要？","当前手动编辑的摘要不会保留。助手会在本旁聊起草，仍需你确认后才会发到主聊。","重新起草",summarize);
                else summarize.run();
            }));
        }
        LinearLayout files=add(p,col());
        Runnable draw=new Runnable(){
            public void run(){
                offered.clear();files.removeAllViews();
                for(Workspace.Line line:db.messages(id,80))if(line.doc>0&&offered.add(line.doc)){
                    Workspace.Doc d=db.doc(line.doc);
                    if(d.hidden){selected.remove(line.doc);continue;}
                    boolean included=selected.contains(line.doc);
                    option(files,included?R.drawable.ic_ok:R.drawable.ic_doc,d.label(),included?"随摘要发送":"可选",()->{
                        if(!selected.remove(line.doc)){
                            if(selected.size()>=8){a.toast("每次最多带 8 份资料");return;}
                            selected.add(line.doc);
                        }
                        run();
                    });
                }
                selected.retainAll(offered);
            }
        };
        draw.run();gap(p,12);
        add(p,action("发到主聊",()->{
            String draft=db.chat(id).draft.trim();
            a.personal.share(id,body.getText().toString(),new java.util.ArrayList<>(selected),SEND_TO_MAIN.matcher(draft).matches());
            a.thread(1);
        }));
    }
}
