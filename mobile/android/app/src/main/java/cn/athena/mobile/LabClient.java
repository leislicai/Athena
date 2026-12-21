package cn.athena.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONObject;
import org.json.JSONException;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Explicit, debug-only loopback transport for the in-memory WorkStore.
 * No constructor or method accepts local conversations, document bodies, credentials or host URLs.
 */
final class LabClient {
    private static final String PROTOCOL="athena-android-lab-v1";
    private static final String BASE="http://127.0.0.1:18792/v1/";
    private static final ExecutorService IO=Executors.newSingleThreadExecutor();
    private final SharedPreferences cache;
    private final Handler main=new Handler(Looper.getMainLooper());
    private int epoch;

    LabClient(Context context){cache=context.getSharedPreferences("lab-only",0);}

    static final class Snapshot {
        final String space,task,execution,file,version,name,title,status,body;
        final int revision,number,pending;
        Snapshot(JSONObject json) throws JSONException {
            if(!PROTOCOL.equals(json.getString("protocol")))throw new JSONException("protocol");
            space=uuid(json,"spaceId");task=uuid(json,"taskId");execution=uuid(json,"executionId");
            file=uuid(json,"fileId");version=uuid(json,"versionId");
            revision=json.getInt("detailRevision");number=json.getInt("versionNumber");pending=json.getInt("pendingCount");
            name=json.getString("name");title=json.getString("title");body=json.getString("body");
            status=json.getString("status");
            if(!(Rules.REVIEW.equals(status)||Rules.DONE.equals(status))||number<1||number>2||
                    body.isEmpty()||body.length()>4096||name.length()>120||title.length()>120||revision<1||
                    pending!=(Rules.DONE.equals(status)?0:1))throw new JSONException("snapshot");
        }
        private static String uuid(JSONObject obj,String key) throws JSONException{
            String value=obj.getString(key);
            if(!UUID.fromString(value).toString().equals(value))throw new JSONException("bad id");
            return value;
        }
        JSONObject command(boolean accept,String operation) throws JSONException{
            return new JSONObject().put("spaceId",space).put("taskId",task).put("executionId",execution)
                    .put("versionId",version).put("detailRevision",revision).put("operationId",operation)
                    .put("accepted",accept).put("note",accept?"":"请加一列负责人");
        }
    }

    interface Reply {void finish(Snapshot updated,String failure);}
    Snapshot cached(){
        try{return new Snapshot(new JSONObject(cache.getString("sample","")));}
        catch(Exception ignored){return null;}
    }
    long cachedAt(){return cache.getLong("stamp",0);}
    void clear(){epoch++;cache.edit().clear().apply();}
    void load(Reply callback){request(null,false,callback);}
    void decide(Snapshot s,boolean accept,Reply callback){request(s,accept,callback);}

    private void request(Snapshot prior,boolean accept,Reply callback) {
        if(!BuildConfig.DEBUG)throw new IllegalStateException("隔离联调仅在调试包启用");
        int current=++epoch;
        IO.execute(()->{
            HttpURLConnection conn=null;
            try {
                String operation=UUID.randomUUID().toString();
                conn=(HttpURLConnection)new URL(BASE+(prior==null?"sample":"decisions")).openConnection(Proxy.NO_PROXY);
                conn.setConnectTimeout(3000);conn.setReadTimeout(4000);conn.setUseCaches(false);
                conn.setInstanceFollowRedirects(false);
                conn.setRequestProperty("X-Athena-Lab",PROTOCOL);
                if(prior!=null){
                    byte[] bytes=prior.command(accept,operation).toString().getBytes(StandardCharsets.UTF_8);
                    conn.setRequestMethod("POST");conn.setRequestProperty("Content-Type","application/json");
                    conn.setDoOutput(true);conn.setFixedLengthStreamingMode(bytes.length);
                    try(OutputStream out=conn.getOutputStream()){out.write(bytes);}
                }
                int status=conn.getResponseCode();
                if(status==409||status==403){
                    fail(current,callback,"工作或测试空间已变化，本次决定未提交。请重新读取。");return;
                }
                if(status!=200)throw new IOException();
                String data;
                try(InputStream stream=conn.getInputStream()){data=new String(TextFiles.readBytes(stream,16384),StandardCharsets.UTF_8);}
                Snapshot snapshot=new Snapshot(new JSONObject(data));
                if(prior!=null&&(!prior.space.equals(snapshot.space)||!prior.task.equals(snapshot.task)
                    ||!prior.file.equals(snapshot.file)||snapshot.revision<=prior.revision||
                    (accept?(!Rules.DONE.equals(snapshot.status)||!prior.version.equals(snapshot.version)||snapshot.number!=prior.number||!prior.execution.equals(snapshot.execution)||!prior.body.equals(snapshot.body)):
                            (!Rules.REVIEW.equals(snapshot.status)||snapshot.number!=prior.number+1||snapshot.version.equals(prior.version)||snapshot.execution.equals(prior.execution))))) {
                    throw new IOException();
                }
                main.post(()->{
                    if(current!=epoch)return;
                    cache.edit().putString("sample",data).putLong("stamp",System.currentTimeMillis()).apply();
                    callback.finish(snapshot,null);
                });
            }catch(Exception error){
                fail(current,callback,prior==null?"未连接到隔离服务。请检查电脑端联调进程和 USB 调试通道。":
                        "未收到有效回执，决定结果未知。请先重新读取，勿重复提交。");
            }finally{if(conn!=null)conn.disconnect();}
        });
    }
    private void fail(int current,Reply cb,String text) {
        main.post(()->{if(epoch==current)cb.finish(null,text);});
    }
}
