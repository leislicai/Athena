package cn.athena.mobile;

import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import java.util.ArrayList;
import java.util.List;

/** Additive v2 -> v3 migration. Never drops a table or rewrites the accepted delivery. */
final class Personal {
    final Workspace w;
    Personal(Workspace w){this.w=w;}
    static void migrate(SQLiteDatabase db){
        db.execSQL("CREATE TABLE goals(id INTEGER PRIMARY KEY,title TEXT NOT NULL,detail TEXT NOT NULL,done INTEGER NOT NULL DEFAULT 0,updated INTEGER NOT NULL)");
        db.execSQL("CREATE TABLE memory(id INTEGER PRIMARY KEY,value TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,updated INTEGER NOT NULL)");
        db.execSQL("ALTER TABLE tasks ADD COLUMN goal_id INTEGER REFERENCES goals(id)");
        db.execSQL("ALTER TABLE tasks ADD COLUMN phase TEXT CHECK(phase IN ('planning','plan_pending','running','paused','interrupted'))");
        db.execSQL("ALTER TABLE tasks ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0");
        for(String k:new String[]{"plan","extra","operation","change_note"})
            db.execSQL("ALTER TABLE tasks ADD COLUMN "+k+" TEXT NOT NULL DEFAULT ''");
        db.execSQL("CREATE INDEX tasks_goal ON tasks(goal_id,updated)");
        db.execSQL("ALTER TABLE threads ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0");
        for(String k:new String[]{"model","analysis"})db.execSQL("ALTER TABLE messages ADD COLUMN "+k+" TEXT NOT NULL DEFAULT ''");
        for(String k:new String[]{"elapsed","tokens","origin"})db.execSQL("ALTER TABLE messages ADD COLUMN "+k+" INTEGER NOT NULL DEFAULT 0");
        for(String k:new String[]{"pinned","hidden","opened"})db.execSQL("ALTER TABLE documents ADD COLUMN "+k+" INTEGER NOT NULL DEFAULT 0");
        for(String k:new String[]{"format","path"})db.execSQL("ALTER TABLE documents ADD COLUMN "+k+" TEXT NOT NULL DEFAULT ''");
        db.execSQL("CREATE INDEX document_recent ON documents(hidden,opened)");
        db.execSQL("CREATE TABLE schedules(id INTEGER PRIMARY KEY,title TEXT NOT NULL,at INTEGER NOT NULL,frequency TEXT NOT NULL,"+
                "kind TEXT NOT NULL,thread_id INTEGER NOT NULL REFERENCES threads(id),policy TEXT NOT NULL,attachment INTEGER NOT NULL,"+
                "state TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,clock TEXT NOT NULL DEFAULT '',scope TEXT NOT NULL DEFAULT '')");
        db.execSQL("CREATE TABLE runs(id INTEGER PRIMARY KEY,schedule_id INTEGER NOT NULL REFERENCES schedules(id), planned INTEGER NOT NULL,"+
                "created INTEGER NOT NULL,body TEXT NOT NULL,doc_id INTEGER REFERENCES documents(id),sent INTEGER NOT NULL,UNIQUE(schedule_id,planned))");
        db.execSQL("CREATE INDEX scheduled_time ON schedules(state,at)");
        db.execSQL("CREATE TABLE folders(id INTEGER PRIMARY KEY,uri TEXT NOT NULL UNIQUE,name TEXT NOT NULL,hidden INTEGER NOT NULL DEFAULT 0)");
        db.execSQL("CREATE TABLE folder_files(folder_id INTEGER REFERENCES folders(id),uri TEXT NOT NULL,name TEXT NOT NULL,"+
                "mime TEXT NOT NULL,PRIMARY KEY(folder_id,uri))");
    }
    void recover(){
        w.write(()->{
            w.db().execSQL("UPDATE messages SET role='interrupted' WHERE role='stream'");
            w.db().execSQL("UPDATE tasks SET phase='interrupted',revision=revision+1 WHERE phase IN ('planning','running')");
            return 0;
        });
    }
    static final class Goal {
        final long id;final String title,detail;final boolean done;
        Goal(Cursor c){id=c.getLong(0);title=c.getString(1);detail=c.getString(2);done=c.getInt(3)>0;}
    }
    List<Goal> goals(){
        List<Goal> items=new ArrayList<>();
        try(Cursor c=w.rows("SELECT id,title,detail,done FROM goals ORDER BY done,updated DESC,id DESC")){
            while(c.moveToNext())items.add(new Goal(c));
        }
        return items;
    }
    Goal goal(long id){
        try(Cursor c=w.rows("SELECT id,title,detail,done FROM goals WHERE id=?",id)){
            Workspace.check(c.moveToFirst());return new Goal(c);
        }
    }
    long saveGoal(long id,String title,String description){
        String name=Rules.required(title,100),info=description.trim();
        if(info.length()>4000)throw new IllegalArgumentException("目标描述过长");
        long now=System.currentTimeMillis();
        if(id==0)return w.insert("goals","title",name,"detail",info,"updated",now);
        goal(id);
        w.db().execSQL("UPDATE goals SET title=?,detail=?,updated=? WHERE id=?",new Object[]{name,info,now,id});
        return id;
    }
    void achieved(long id,boolean done){
        goal(id);
        w.db().execSQL("UPDATE goals SET done=?,updated=? WHERE id=?",new Object[]{done?1:0,System.currentTimeMillis(),id});
    }
    List<Workspace.Task> linked(long id){
        List<Workspace.Task> result=new ArrayList<>();
        try(Cursor c=w.rows(Workspace.TASKS+"WHERE t.goal_id=? ORDER BY t.pinned DESC,t.updated DESC,t.id DESC",id)){
            while(c.moveToNext())result.add(new Workspace.Task(c));
        }
        return result;
    }
    void link(long id,long goal){
        w.write(()->{
            Workspace.Task t=w.task(id);
            String title=goal==0?"":goal(goal).title;
            w.db().execSQL("UPDATE tasks SET goal_id=?,updated=? WHERE id=?",new Object[]{Workspace.optional(goal),System.currentTimeMillis(),id});
            if(t.goal!=goal)w.message(t.thread,"local",goal==0?"已解除目标关联":"已关联目标「"+title+"」",id,0);
            return 0;
        });
    }
    void pin(String table,long id,boolean value){
        if(!table.equals("threads")&&!table.equals("documents")&&!table.equals("tasks"))throw new IllegalArgumentException();
        w.db().execSQL("UPDATE "+table+" SET pinned=? WHERE id=?",new Object[]{value?1:0,id});
    }
    void renameChat(long id,String title){
        Workspace.check(id>1);
        w.db().execSQL("UPDATE threads SET title=? WHERE id=?",new Object[]{Rules.required(title,80),id});
    }
    void share(long chat,String summary,long doc){
        share(chat,summary,doc==0?java.util.Collections.emptyList():java.util.Collections.singletonList(doc),false);
    }
    void share(long chat,String summary,List<Long> docs,boolean clear){
        w.write(()->{
            Workspace.Chat c=w.chat(chat);Workspace.check(c.id!=1);
            if(docs.size()>8||new java.util.HashSet<>(docs).size()!=docs.size())
                throw new IllegalArgumentException("每次可选择最多 8 个不同的资料版本");
            for(long version:docs){
                Workspace.check(w.scalar("SELECT count(*) FROM messages WHERE thread_id=? AND doc_id=?",chat,version)>0);
                Workspace.check(!w.doc(version).hidden);
            }
            long first=docs.isEmpty()?0:docs.get(0);
            w.message(1,"local","来自「"+c.name+"」\n\n"+Rules.required(summary,8000),0,first);
            for(int i=1;i<docs.size();i++)w.message(1,"local","「"+c.name+"」随附资料 "+(i+1),0,docs.get(i));
            w.message(chat,"local","已将选定的摘要"+(docs.isEmpty()?"":"和 "+docs.size()+" 份资料版本")+"发到主聊。",0,0);
            if(clear)w.draft(chat,"",0);
            return 0;
        });
    }
    static final class Memory {
        final long id;final String value;final boolean enabled;
        Memory(Cursor c){id=c.getLong(0);value=c.getString(1);enabled=c.getInt(2)!=0;}
    }
    List<Memory> memories(){
        List<Memory> result=new ArrayList<>();
        try(Cursor c=w.rows("SELECT id,value,enabled FROM memory ORDER BY updated DESC,id DESC")){
            while(c.moveToNext())result.add(new Memory(c));
        }
        return result;
    }
    long saveMemory(long id,String value){
        String text=Rules.required(value,500);
        if(id==0)return w.insert("memory","value",text,"updated",System.currentTimeMillis());
        w.db().execSQL("UPDATE memory SET value=?,updated=? WHERE id=?",new Object[]{text,System.currentTimeMillis(),id});
        return id;
    }
    void enableMemory(long id,boolean enabled){
        w.db().execSQL("UPDATE memory SET enabled=? WHERE id=?",new Object[]{enabled?1:0,id});
    }
    void forget(long id){w.db().execSQL("DELETE FROM memory WHERE id=?",new Object[]{id});}
    String instructions(){
        StringBuilder b=new StringBuilder();
        for(Memory m:memories())if(m.enabled&&b.length()<500){
            int available=500-b.length();
            if(available<4)break;
            b.append("\n- ").append(Assistant.clip(m.value,available-3));
        }
        return b.length()==0?"":"\n我的偏好"+b;
    }
    void addRequirements(Workspace.Task old,String value){
        String next=Rules.required((old.extra+"\n"+Rules.required(value,2000)).trim(),6000);
        w.write(()->{
            Workspace.Task t=w.task(old.id);
            Workspace.check(old.rev==t.rev&&(Rules.START.equals(t.status)||"plan_pending".equals(t.status)));
            w.db().execSQL("UPDATE tasks SET extra=?,plan='',phase=NULL,revision=revision+1,updated=? WHERE id=?",
                    new Object[]{next,System.currentTimeMillis(),t.id});
            w.message(t.thread,"user","补充要求 · "+value,t.id,0);
            return 0;
        });
    }
    void savePlan(Workspace.Task old,String value){
        String plan=Rules.required(value,12000);
        w.write(()->{
            Workspace.Task t=w.task(old.id);
            Workspace.check(t.rev==old.rev&&("plan_pending".equals(t.status)||Rules.START.equals(t.status)));
            w.db().execSQL("UPDATE tasks SET phase='plan_pending',plan=?,operation='',revision=revision+1,updated=? WHERE id=?",
                    new Object[]{plan,System.currentTimeMillis(),t.id});
            w.message(t.thread,"local","计划已更新，等待确认。",t.id,0);
            return 0;
        });
    }
    static boolean running(String status){return "running".equals(status)||"planning".equals(status);}
    static boolean needsResume(String status){return "paused".equals(status)||"interrupted".equals(status);}
    Workspace.Task start(Workspace.Task old,String job,String note){
        return w.write(()->{
            Workspace.Task t=w.task(old.id);Workspace.check(t.rev==old.rev);
            boolean again=needsResume(t.status)&&t.operation.equals(job);
            boolean plan=job.equals("plan"),revision=job.equals("revision");
            Workspace.check(again|| (plan&&Rules.START.equals(t.status))
                    || (job.equals("execute")&&(Rules.START.equals(t.status)||"plan_pending".equals(t.status)))
                    || (revision&&Rules.REVIEW.equals(t.status)&&w.doc(t.delivery).seen));
            String change=revision?Rules.required(again?t.change:note,500):"";
            w.db().execSQL("UPDATE tasks SET phase=?,operation=?,change_note=?,revision=revision+1,updated=? WHERE id=?",
                    new Object[]{plan?"planning":"running",job,change,System.currentTimeMillis(),t.id});
            if(!again&&revision){
                w.message(t.thread,"user","要求修改 v"+t.version+" · "+change,t.id,0);
                w.db().execSQL("UPDATE reminders SET state='closed' WHERE task_id=? AND delivery IS NOT NULL",new Object[]{t.id});
            }
            w.message(t.thread,"local",again?"已重新开始处理。":plan?"正在制定工作计划。":
                revision?"正在根据意见起草新版。":t.plan.isEmpty()?"开始执行工作。":"已确认计划，开始执行。",t.id,0);
            return w.task(t.id);
        });
    }
    void stop(Workspace.Task job,boolean paused){
        w.write(()->{
            Workspace.Task t=w.task(job.id);
            if(t.rev==job.rev&&running(t.status)){
                w.db().execSQL("UPDATE tasks SET phase=?,revision=revision+1,updated=? WHERE id=?",
                        new Object[]{paused?"paused":"interrupted",System.currentTimeMillis(),t.id});
            }return 0;
        });
    }
    void restore(Workspace.Task old){
        w.write(()->{
            Workspace.Task t=w.task(old.id);Workspace.check(t.rev==old.rev&&needsResume(t.status));
            w.db().execSQL("UPDATE tasks SET phase=?,operation='',change_note='',revision=revision+1 WHERE id=?",
                    new Object[]{t.delivery==0&&!t.plan.isEmpty()?"plan_pending":null,t.id});
            w.message(t.thread,"local","已结束本次尝试，原内容保持不变。",t.id,0);
            return 0;
        });
    }
    long complete(Workspace.Task job,String text){
        return w.write(()->{
            Workspace.Task t=w.task(job.id);Workspace.check(job.rev==t.rev&&running(t.status));
            if("plan".equals(t.operation)){
                String plan=Rules.required(text,12000);
                w.db().execSQL("UPDATE tasks SET phase='plan_pending',plan=?,operation='',revision=revision+1,updated=? WHERE id=?",
                        new Object[]{plan,System.currentTimeMillis(),t.id});
                w.message(t.thread,"local","计划已生成，请核对后再执行。",t.id,0);
                return 0L;
            }
            if(t.delivery>0&&w.doc(t.delivery).body.trim().equals(text.trim()))throw new IllegalArgumentException("没有产生新内容，请调整要求");
            return w.deliver(t,Rules.document(text),t.due,t.change);
        });
    }
    long beginReply(long thread,long task,String model,long origin){
        long id=w.message(thread,"stream","",task,0);
        w.db().execSQL("UPDATE messages SET model=?,origin=? WHERE id=?",new Object[]{model,origin,id});
        return id;
    }
    void fragment(long id,String text){
        w.db().execSQL("UPDATE messages SET text=? WHERE id=? AND role='stream'",new Object[]{text,id});
    }
    void endReply(long id,String role,String text,String detail,long elapsed,long tokens){
        w.db().execSQL("UPDATE messages SET role=?,text=?,analysis=?,elapsed=?,tokens=? WHERE id=? AND role='stream'",
                new Object[]{role,text,detail,elapsed,tokens,id});
    }
    static final String LINES="SELECT id,role,text,task_id,doc_id,model,elapsed,tokens,analysis FROM messages ";
    Workspace.Line line(long id){
        try(Cursor c=w.rows(LINES+"WHERE id=?",id)){
            Workspace.check(c.moveToFirst());return new Workspace.Line(c);
        }
    }
    long origin(long id){return w.scalar("SELECT origin FROM messages WHERE id=?",id);}
    List<Workspace.Line> history(long chat,long before){
        List<Workspace.Line> rows=new ArrayList<>();
        try(Cursor c=w.rows(LINES+"WHERE thread_id=? AND id<? AND (task_id IS NULL OR task_id NOT IN (SELECT id FROM tasks WHERE example=1)) AND role IN ('user','assistant','local','schedule') ORDER BY id DESC LIMIT 18",chat,before)){
            while(c.moveToNext())rows.add(new Workspace.Line(c));
        }
        return rows;
    }
    void removeMessage(long id,long thread){
        w.write(()->{
            Workspace.check(w.scalar("SELECT count(*) FROM messages WHERE id=? AND thread_id=? AND task_id IS NULL AND role<>'stream'",id,thread)==1);
            w.db().execSQL("UPDATE messages SET origin=0 WHERE thread_id=? AND origin=? AND role<>'schedule'",new Object[]{thread,id});
            w.db().execSQL("DELETE FROM messages WHERE id=? AND thread_id=?",new Object[]{id,thread});return 0;
        });
    }
}
