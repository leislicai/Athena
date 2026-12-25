package cn.athena.mobile;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;

/** One installation-local personal notebook. The isolated desktop fixture never writes to this database. */
final class Workspace extends SQLiteOpenHelper {
    private static Workspace instance;
    static synchronized Workspace open(Context context) {
        if (instance == null) {
            Workspace fresh=new Workspace(context.getApplicationContext());
            new Personal(fresh).recover();
            instance=fresh;
        }
        return instance;
    }

    Workspace(Context context) { this(context,"athena-local.db"); }
    Workspace(Context context,String name) { super(context,name,null,3); }
    @Override public void onConfigure(SQLiteDatabase db) { db.setForeignKeyConstraintsEnabled(true); }
    @Override public void onCreate(SQLiteDatabase db) {
        createBase(db);
        Personal.migrate(db);
    }
    static void createBase(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE threads(id INTEGER PRIMARY KEY, title TEXT NOT NULL, draft TEXT NOT NULL DEFAULT '', " +
                "draft_doc INTEGER, updated INTEGER NOT NULL)");
        db.execSQL("INSERT INTO threads(id,title,updated) VALUES(1,'主聊',0)");
        db.execSQL("CREATE TABLE tasks(id INTEGER PRIMARY KEY, thread_id INTEGER NOT NULL REFERENCES threads(id), " +
                "title TEXT NOT NULL, source TEXT NOT NULL, status TEXT NOT NULL, due TEXT NOT NULL DEFAULT '', " +
                "revision INTEGER NOT NULL DEFAULT 1, delivery INTEGER, accepted INTEGER, example INTEGER NOT NULL, " +
                "updated INTEGER NOT NULL, file_key TEXT NOT NULL UNIQUE, source_doc INTEGER, " +
                "CHECK(status IN ('awaiting_start','blocked','awaiting_confirm','confirmed','cancelled')), " +
                "CHECK((status='confirmed')=(accepted IS NOT NULL)), CHECK(accepted IS NULL OR accepted=delivery))");
        db.execSQL("CREATE TABLE documents(id INTEGER PRIMARY KEY, file_key TEXT NOT NULL, version INTEGER NOT NULL," +
                "task_id INTEGER REFERENCES tasks(id), name TEXT NOT NULL, body TEXT NOT NULL, " +
                "kind TEXT NOT NULL CHECK(kind IN ('delivery','copy','import')), seen INTEGER NOT NULL, " +
                "note TEXT NOT NULL, created INTEGER NOT NULL, UNIQUE(file_key,version))");
        db.execSQL("CREATE TABLE messages(id INTEGER PRIMARY KEY, thread_id INTEGER NOT NULL REFERENCES threads(id), " +
                "role TEXT NOT NULL, text TEXT NOT NULL, task_id INTEGER REFERENCES tasks(id), " +
                "doc_id INTEGER REFERENCES documents(id), created INTEGER NOT NULL)");
        db.execSQL("CREATE TABLE reminders(id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL REFERENCES tasks(id), " +
                "delivery INTEGER REFERENCES documents(id), at INTEGER NOT NULL, state TEXT NOT NULL " +
                "CHECK(state IN ('waiting','due','closed')))");
        db.execSQL("CREATE INDEX reminders_time ON reminders(state,at)");
        createDraftStorage(db);
        db.execSQL("CREATE INDEX thread_messages ON messages(thread_id,id)");
        db.execSQL("CREATE INDEX document_task ON documents(task_id,version)");
        db.execSQL("CREATE INDEX task_order ON tasks(updated DESC,id DESC)");
    }
    private static void createDraftStorage(SQLiteDatabase db){
        db.execSQL("CREATE UNIQUE INDEX IF NOT EXISTS single_alarm ON reminders(task_id) WHERE state<>'closed'");
        db.execSQL("CREATE TABLE IF NOT EXISTS editor_drafts(owner TEXT PRIMARY KEY, heading TEXT NOT NULL, body TEXT)");
    }
    @Override public void onUpgrade(SQLiteDatabase db, int old, int next) {
        if(old==1){createDraftStorage(db);old=2;}
        if(old==2&&next==3){Personal.migrate(db);return;}
        throw new IllegalStateException("需要迁移本机工作库，请保留原始数据");
    }

    static final class Editor {
        final String heading,body;
        Editor(String heading,String body){this.heading=heading;this.body=body;}
        static String task(long chat,long doc,boolean fromComposer,String initial){
            // Source-specific keys prevent a draft on one message from being restored onto a different message.
            return "task:"+chat+":"+doc+":"+fromComposer+":"+initial;
        }
        static String revision(long doc){return "revision:"+doc;}
    }
    Editor editor(String key){
        try(Cursor c=rows("SELECT heading,body FROM editor_drafts WHERE owner=?",key)){
            return c.moveToFirst()?new Editor(c.getString(0),c.getString(1)):null;
        }
    }
    void saveEditor(String key,String heading,String body){
        if(heading.isEmpty()&&(body==null||body.isEmpty())){dropEditor(key);return;}
        db().execSQL("INSERT OR REPLACE INTO editor_drafts(owner,heading,body) VALUES(?,?,?)",new Object[]{key,heading,body});
    }
    void dropEditor(String key){db().execSQL("DELETE FROM editor_drafts WHERE owner=?",new Object[]{key});}
    long submitEditor(String key,Supplier<Long> commit){
        return write(()->{long result=commit.get();dropEditor(key);return result;});
    }

    static final class Task {
        final long id, thread, rev, delivery, accepted, updated, sourceDoc, goal;
        final boolean pinned;
        final String plan, extra, goalName, operation, change;
        final String title, source, status, due, fileKey;
        final boolean example, fresh;
        final int version;
        Task(Cursor c) {
            id=c.getLong(0); thread=c.getLong(1); title=c.getString(2); source=c.getString(3);
            status=c.getString(4); due=c.getString(5); rev=c.getLong(6); delivery=c.getLong(7);
            accepted=c.getLong(8); example=c.getInt(9)==1; updated=c.getLong(10); fileKey=c.getString(11);
            sourceDoc=c.getLong(12); version=c.getInt(13);
            fresh=Rules.REVIEW.equals(status) && version>0 && c.getInt(14)==0;
            goal=c.getLong(15);goalName=c.getString(16);pinned=c.getInt(17)==1;
            plan=c.getString(18);extra=c.getString(19);operation=c.getString(20);change=c.getString(21);
        }
        String label() { return Rules.label(status) + (version>0 ? " · v"+version : ""); }
    }

    static final class Doc {
        final long id, task, created;
        final int version;
        final String fileKey, name, body, kind, note, format, path;
        final boolean pinned,hidden;
        final long opened;
        final boolean seen;
        Doc(Cursor c) {
            id=c.getLong(0); fileKey=c.getString(1); version=c.getInt(2); task=c.getLong(3);
            name=c.getString(4); body=c.getString(5); kind=c.getString(6); seen=c.getInt(7)==1;
            note=c.getString(8); created=c.getLong(9);
            pinned=c.getInt(10)!=0;hidden=c.getInt(11)!=0;opened=c.getLong(12);format=c.getString(13);path=c.getString(14);
        }
        String label() { return name+" · v"+version; }
    }

    static final class Chat {
        final long id, ref;
        final String name, draft, last;
        final boolean pinned;
        Chat(Cursor c) {
            id=c.getLong(0); name=c.getString(1); draft=c.getString(2); ref=c.getLong(3); last=c.getString(4);pinned=c.getInt(5)!=0;
        }
    }

    static final class Line {
        final long id, task, doc;
        final String role, text, model, analysis;
        final long elapsed,tokens;
        Line(Cursor c) { id=c.getLong(0); role=c.getString(1); text=c.getString(2); task=c.getLong(3); doc=c.getLong(4); model=c.getString(5);elapsed=c.getLong(6);tokens=c.getLong(7);analysis=c.getString(8); }
    }

    static final class Bell {
        final long id, task, doc, at;
        final String state, title;
        Bell(Cursor c) {
            id=c.getLong(0);task=c.getLong(1);doc=c.getLong(2);at=c.getLong(3);
            state=c.getString(4);title=c.getString(5);
        }
    }

    static final String TASKS = "SELECT t.id,t.thread_id,t.title,t.source,coalesce(t.phase,t.status),t.due,t.revision,t.delivery,t.accepted," +
            "t.example,t.updated,t.file_key,t.source_doc,d.version,d.seen,t.goal_id,coalesce(g.title,''),t.pinned,t.plan,t.extra,t.operation,t.change_note " +
            "FROM tasks t LEFT JOIN documents d ON t.delivery=d.id LEFT JOIN goals g ON g.id=t.goal_id ";
    private static final String CHATS = "SELECT t.id,t.title,t.draft,t.draft_doc,coalesce((SELECT substr(text,1,90) FROM messages " +
            "WHERE thread_id=t.id ORDER BY id DESC LIMIT 1),''),t.pinned FROM threads t ";
    private static final String BELLS = "SELECT r.id,r.task_id,r.delivery,r.at,r.state,t.title FROM reminders r JOIN tasks t ON t.id=r.task_id ";
    SQLiteDatabase db() { return getWritableDatabase(); }
    Cursor rows(String sql, Object... args) {
        String[] params=new String[args.length];
        for(int i=0;i<args.length;i++) params[i]=String.valueOf(args[i]);
        return db().rawQuery(sql,params);
    }
    long scalar(String sql, Object... args) {
        try(Cursor c=rows(sql,args)){return c.moveToFirst()?c.getLong(0):0;}
    }
    long insert(String table, Object... fields) {
        ContentValues v=new ContentValues();
        for(int i=0;i<fields.length;i+=2){
            String k=(String)fields[i];Object value=fields[i+1];
            if(value==null)v.putNull(k);
            else if(value instanceof Number)v.put(k,((Number)value).longValue());
            else v.put(k,String.valueOf(value));
        }
        return db().insertOrThrow(table,null,v);
    }
    <T> T write(Supplier<T> operation) {
        SQLiteDatabase db=db();
        db.beginTransaction();
        try{ T result=operation.get();db.setTransactionSuccessful();return result; }
        finally{db.endTransaction();}
    }
    static Long optional(long id){return id==0?null:id;}
    private static long now(){return System.currentTimeMillis();}
    static void check(boolean ok){if(!ok)throw new IllegalArgumentException("内容已变化，请重新打开核对");}

    Task task(long id) {
        try(Cursor c=rows(TASKS+"WHERE t.id=?",id)){
            check(c.moveToFirst());return new Task(c);
        }
    }
    List<Task> tasks() {
        List<Task> result=new ArrayList<>();
        try(Cursor c=rows(TASKS+"ORDER BY t.pinned DESC,t.updated DESC,t.id DESC")){while(c.moveToNext())result.add(new Task(c));}
        return result;
    }
    int pending(){return (int)scalar("SELECT count(*) FROM tasks WHERE coalesce(phase,status) IN ('blocked','awaiting_start','awaiting_confirm','paused','plan_pending','interrupted')");}
    boolean unread(){return scalar("SELECT 1 FROM tasks t JOIN documents d ON d.id=t.delivery WHERE t.status='awaiting_confirm' AND t.phase IS NULL AND d.seen=0 LIMIT 1")==1;}
    long example(){return scalar("SELECT id FROM tasks WHERE example=1 ORDER BY id DESC LIMIT 1");}

    Doc doc(long id) {
        try(Cursor c=rows("SELECT * FROM documents WHERE id=?",id)){check(c.moveToFirst());return new Doc(c);}
    }
    List<Doc> documents(long task) {
        List<Doc> out=new ArrayList<>();
        String sql="SELECT id,file_key,version,task_id,name,substr(body,1,140),kind,seen,note,created,pinned,hidden,opened,format,path FROM documents ";
        try(Cursor c=task>0?rows(sql+"WHERE task_id=? ORDER BY version DESC",task):
                rows(sql+"WHERE hidden=0 ORDER BY pinned DESC,id DESC")){while(c.moveToNext())out.add(new Doc(c));}
        return out;
    }
    void read(long doc) {db().execSQL("UPDATE documents SET seen=1,opened=? WHERE id=?",new Object[]{now(),doc});}
    long importText(String name,String text) {
        return insert("documents","file_key",UUID.randomUUID(),"version",1,"name",Rules.required(name,180),
                "body",Rules.document(text),"kind","import","seen",1,"note","","created",now());
    }
    long copy(long id,String text) {
        return write(()->{
            Doc original=doc(id);
            long version=scalar("SELECT MAX(version) FROM documents WHERE file_key=?",original.fileKey);
            check(version==original.version);
            if(original.task>0) check(Rules.DONE.equals(task(original.task).status));
            return insert("documents","file_key",original.fileKey,"version",version+1,"task_id",optional(original.task),
                "name",original.name,"body",Rules.document(text),"kind","copy",
                "seen",1,"note","独立资料副本","created",now());
        });
    }
    boolean latest(Doc d){return scalar("SELECT MAX(version) FROM documents WHERE file_key=?",d.fileKey)==d.version;}
    Chat chat(long id){
        try(Cursor c=rows(CHATS+"WHERE t.id=?",id)){check(c.moveToFirst());return new Chat(c);}
    }
    List<Chat> chats(){
        List<Chat> out=new ArrayList<>();
        try(Cursor c=rows(CHATS+"ORDER BY (t.id=1) DESC,t.pinned DESC,t.updated DESC,t.id DESC")){while(c.moveToNext())out.add(new Chat(c));}
        return out;
    }
    List<Line> messages(long chat,int limit){
        List<Line> out=new ArrayList<>();
        try(Cursor c=rows("SELECT id,role,text,task_id,doc_id,model,elapsed,tokens,analysis FROM messages WHERE thread_id=? ORDER BY id DESC LIMIT ?",chat,limit)){
            while(c.moveToNext())out.add(new Line(c));}
        java.util.Collections.reverse(out);
        return out;
    }
    List<Line> questions(long thread,long doc){
        List<Line> result=new ArrayList<>();
        try(Cursor c=rows(Personal.LINES+"WHERE thread_id=? AND task_id IS NULL AND ((doc_id=? AND role='user') OR " +
                "(role IN ('assistant','interrupted','stopped','stream') AND origin IN (SELECT id FROM messages WHERE thread_id=? AND doc_id=? AND role='user' AND task_id IS NULL))) "+
                "ORDER BY id DESC LIMIT 12",thread,doc,thread,doc)){
            while(c.moveToNext())result.add(new Line(c));
        }
        java.util.Collections.reverse(result);return result;
    }
    List<Line> events(int limit){
        List<Line> out=new ArrayList<>();
        try(Cursor c=rows("SELECT id,role,text,task_id,doc_id,model,elapsed,tokens,analysis FROM messages WHERE role='local' AND task_id IS NOT NULL ORDER BY id DESC LIMIT ?",limit)){
            while(c.moveToNext())out.add(new Line(c));
        }
        return out;
    }
    long newChat(String title){return insert("threads","title",Rules.required(title,80),"updated",now());}
    void draft(long chat,String text,long doc) {
        if(text.length()>8000)throw new IllegalArgumentException("草稿请控制在 8000 字以内");
        if(doc!=0)check(scalar("SELECT 1 FROM documents WHERE id=?",doc)==1);
        db().execSQL("UPDATE threads SET draft=?,draft_doc=? WHERE id=?",new Object[]{text,optional(doc),chat});
    }
    long message(long chat,String role,String text,long task,long doc) {
        long mid=insert("messages","thread_id",chat,"role",role,"text",text,"task_id",optional(task),"doc_id",optional(doc),"created",now());
        db().execSQL("UPDATE threads SET updated=? WHERE id=?",new Object[]{now(),chat});
        return mid;
    }
    void send(long chat,String raw,long doc) {
        String text=Rules.required(raw,8000);
        write(()->{
            if(doc>0) doc(doc);
            message(chat,"user",text,0,doc);
            List<String> waiting=new ArrayList<>();
            for(Task t:tasks())if(Rules.pending(t.status))waiting.add(t.title+" · "+t.label());
            message(chat,"local",Rules.localReply(text,waiting),0,0);
            draft(chat,"",0);
            return null;
        });
    }

    long create(String title,String source,long chat,long reference,boolean sample,boolean clearDraft) {
        return write(()->{
            if (sample && example()>0) return example();
            String clean=Rules.required(title,80),input=Rules.required(source,8000);
            if(reference>0)doc(reference);
            long thread=chat==0?newChat(clean):chat;
            long id=insert("tasks","thread_id",thread,"title",clean,"source",input,
                    "status",sample?Rules.BLOCKED:Rules.START,"example",sample?1:0,"updated",now(),
                    "file_key",UUID.randomUUID(),"source_doc",optional(reference));
            message(thread,"user",input,id,reference);
            message(thread,"local",sample?"这份示例清单需要补充交付日期。":"已加入待我处理。打开工作后，可以先制订计划，也可以直接执行。",id,0);
            if(clearDraft)draft(thread,"",0);
            return id;
        });
    }
    long generate(long id,long revision,String due) {
        return write(()->{
            Task t=task(id);
            check(t.rev==revision && (Rules.START.equals(t.status)||Rules.BLOCKED.equals(t.status)));
            if(t.example){
                try{java.time.LocalDate.parse(Rules.required(due,80));}
                catch(java.time.format.DateTimeParseException error){throw new IllegalArgumentException("请选择有效的日期");}
            }
            String body=Rules.compose(t.source,due,t.example,false);
            if(!t.extra.isEmpty())body+="\n\n补充要求\n"+t.extra;
            return deliver(t,body,due,"");
        });
    }
    private Task reviewable(long id,long revision,long delivery){
        Task t=task(id);Doc d=doc(delivery);
        check(d.task==id && d.kind.equals("delivery") && Rules.canDecide(t.status,t.delivery,delivery,t.rev,revision,d.seen));
        return t;
    }
    long revise(long id,long revision,long delivery,String note,String body) {
        return write(()->{
            Task t=reviewable(id,revision,delivery);
            String clean=Rules.document(body);
            if(clean.trim().equals(doc(delivery).body.trim()))throw new IllegalArgumentException("请修改正文后再提交新版");
            String reason=Rules.required(note,500);
            message(t.thread,"user","要求修改 v"+t.version+" · "+reason,id,0);
            return deliver(t,clean,t.due,reason);
        });
    }
    long deliver(Task t,String body,String due,String note) {
        if(t.delivery>0)dropEditor(Editor.revision(t.delivery));
        int version=t.version+1;
        long id=insert("documents","file_key",t.fileKey,"task_id",t.id,"version",version,"name",t.title,
                "body",body,"kind","delivery","seen",0,"note",note,"created",now());
        db().execSQL("UPDATE tasks SET delivery=?,status='awaiting_confirm',phase=NULL,operation='',change_note='',due=?,revision=revision+1,updated=? WHERE id=?",
                new Object[]{id,due,now(),t.id});
        db().execSQL("UPDATE reminders SET state='closed' WHERE task_id=? AND delivery IS NOT NULL",new Object[]{t.id});
        message(t.thread,"local","已提交 v"+version+"，请核对这次交付。",t.id,id);
        return id;
    }
    void decide(long id,long revision,long delivery){
        write(()->{
            Task t=reviewable(id,revision,delivery);
            dropEditor(Editor.revision(delivery));
            db().execSQL("UPDATE tasks SET status='confirmed',accepted=delivery,revision=revision+1,updated=? WHERE id=?",new Object[]{now(),id});
            message(t.thread,"local","已确认 v"+t.version+"，交付记录已固定。",id,delivery);
            closeTaskBells(id);
            return null;
        });
    }
    void cancel(long id,long revision){
        write(()->{
            Task t=task(id);check(t.rev==revision && Rules.undecided(t.status));
            if(t.delivery>0)dropEditor(Editor.revision(t.delivery));
            db().execSQL("UPDATE tasks SET status='cancelled',phase=NULL,operation='',change_note='',revision=revision+1,updated=? WHERE id=?",new Object[]{now(),id});
            message(t.thread,"local","工作已取消，历史资料保留。",id,0);
            closeTaskBells(id);
            return null;
        });
    }
    private void closeTaskBells(long task){
        db().execSQL("UPDATE reminders SET state='closed' WHERE task_id=?",new Object[]{task});
    }
    long schedule(long task,long delivery,long at){
        return write(()->{
            Task t=task(task);
            check(Rules.notifyFor(t.status,t.delivery,delivery,delivery>0));
            if(at<=now())throw new IllegalArgumentException("请选择未来的时间");
            // Each round needs a fresh id. A delayed "later" action from a previous round
            // must never change a newer reminder, even when it points to the same delivery.
            closeTaskBells(task);
            return insert("reminders","task_id",task,"delivery",optional(delivery),"at",at,"state","waiting");
        });
    }
    long snooze(long id,long at) {
        return write(()->{
            Bell b=bell(id);
            if(b==null||!"due".equals(b.state))return 0L;
            return schedule(b.task,b.doc,at);
        });
    }
    List<Bell> bells() {
        List<Bell> out=new ArrayList<>();
        try(Cursor c=rows(BELLS+"WHERE r.state<>'closed' ORDER BY r.at ASC")){while(c.moveToNext())out.add(new Bell(c));}
        return out;
    }
    Bell bell(long id) {
        try(Cursor c=rows(BELLS+"WHERE r.id=? AND r.state<>'closed'",id)){return c.moveToFirst()?new Bell(c):null;}
    }
    void closeBell(long id){
        db().execSQL("UPDATE reminders SET state='closed' WHERE id=?",new Object[]{id});
    }
    Bell fire(long id,long now) {
        return write(()->{
            Bell b=bell(id);
            if(b==null||!b.state.equals("waiting")||b.at>now)return null;
            Task t=task(b.task);
            if(!Rules.notifyFor(t.status,t.delivery,b.doc,b.doc!=0)){closeBell(id);return null;}
            db().execSQL("UPDATE reminders SET state='due' WHERE id=?",new Object[]{id});
            message(t.thread,"local","到点提醒 · "+t.title,t.id,b.doc);
            return bell(id);
        });
    }
}
