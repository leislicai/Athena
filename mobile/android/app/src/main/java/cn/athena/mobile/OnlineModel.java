package cn.athena.mobile;

import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.CancellationException;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

/** Text only. No tool calls, redirects, tracing of content, or automatic retries. */
final class OnlineModel {
    private volatile HttpURLConnection connection;
    long tokens;
    static final class Failure extends IOException{
        Failure(String reason){super(reason);}
    }
    static String error(int status){
        if(status==401||status==403)return "密钥无效或无权使用该模型";
        if(status==402)return "模型余额或额度不足";
        if(status==404)return "模型或接口地址无效";
        if(status==429)return "请求过于频繁或超出额度";
        if(status>=300&&status<400)return "已阻止跳转，请填写最终服务地址";
        return status>=500?"模型服务暂时不可用":"请求未被接受，请检查模型设置";
    }
    static JSONObject request(Models.Route r,List<String[]> messages,int max)throws Exception{
        boolean anth=Models.ANTHROPIC.equals(r.protocol);
        JSONObject req=new JSONObject().put("model",r.model).put("stream",true).put("max_tokens",max);
        JSONArray content=new JSONArray();
        String last="";
        for(String[] msg:messages){
            if(anth&&msg[0].equals("system")){req.put("system",msg[1]);continue;}
            if(anth&&last.equals(msg[0])){
                JSONObject tail=content.getJSONObject(content.length()-1);
                tail.put("content",tail.getString("content")+"\n"+msg[1]);
            }else content.put(new JSONObject().put("role",msg[0]).put("content",msg[1]));
            last=msg[0];
        }
        return req.put("messages",content);
    }
    String generate(Models models,Models.Route r,List<String[]> messages,int max,BooleanSupplier cancelled,
            Consumer<String> output)throws Exception{
        if(!r.online()||!Models.address(r.base,r.protocol).equals(r.base))throw new Failure("请检查服务商地址");
        String key=models.secret(r);
        byte[] request=request(r,messages,max).toString().getBytes(StandardCharsets.UTF_8);
        if(request.length>196608)throw new Failure("本轮文字太多，请缩短后发送");
        HttpURLConnection c=(HttpURLConnection)new URL(r.endpoint()).openConnection();
        connection=c;
        try{
            if(cancelled.getAsBoolean())throw new CancellationException();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000);c.setReadTimeout(70000);c.setUseCaches(false);
            c.setRequestMethod("POST");
            c.setRequestProperty("Content-Type","application/json; charset=utf-8");
            c.setRequestProperty("Accept","text/event-stream, application/json");
            if(Models.ANTHROPIC.equals(r.protocol)){
                c.setRequestProperty("x-api-key",key);c.setRequestProperty("anthropic-version","2023-06-01");
            }else c.setRequestProperty("Authorization","Bearer "+key);
            c.setDoOutput(true);c.setFixedLengthStreamingMode(request.length);
            try(OutputStream stream=c.getOutputStream()){stream.write(request);}
            int code=c.getResponseCode();
            if(code!=200)throw new Failure(error(code));
            try(InputStream in=c.getInputStream()){
                return parse(in,c.getContentType()!=null&&c.getContentType().contains("application/json"),cancelled,output);
            }
        }catch(Failure|CancellationException e){throw e;}
        catch(Exception e){
            if(cancelled.getAsBoolean())throw new CancellationException();
            throw new Failure("连接中断或响应格式不受支持，请核对服务商设置");
        }finally{connection=null;c.disconnect();}
    }
    void cancel(){
        HttpURLConnection c=connection;
        if(c!=null)new Thread(c::disconnect,"close-assistant-stream").start();
    }
    String parse(InputStream in,boolean single,BooleanSupplier stop,Consumer<String> publish)throws Exception{
        BufferedReader src=new BufferedReader(new InputStreamReader(in,StandardCharsets.UTF_8));
        StringBuilder answer=new StringBuilder();
        boolean ended=false,limited=false;
        int bytes=0;
        while(true){
            if(stop.getAsBoolean())throw new CancellationException();
            String data;
            if(single)data=new String(TextFiles.readBytes(in,1048576),StandardCharsets.UTF_8);
            else{
                String line=src.readLine();
                if(line==null)break;
                bytes+=line.length()+1;
                if(bytes>4194304)throw new Failure("模型输出超过限制");
                if(!line.startsWith("data:"))continue;
                data=line.substring(5).trim();
                if(data.equals("[DONE]")){ended=true;break;}
                if(data.isEmpty())continue;
            }
            JSONObject chunk=new JSONObject(data);
            if(chunk.has("error"))throw new Failure("模型服务未完成本次请求");
            JSONObject usage=chunk.optJSONObject("usage"),message=chunk.optJSONObject("message");
            if(message!=null&&message.has("usage"))usage=message.optJSONObject("usage");
            if(usage!=null){
                if(usage.has("total_tokens"))tokens=usage.optLong("total_tokens",0);
                else tokens+=usage.optLong("input_tokens",0)+usage.optLong("output_tokens",0);
            }
            String piece="";
            JSONArray choices=chunk.optJSONArray("choices");
            if(choices!=null&&choices.length()>0){
                JSONObject first=choices.getJSONObject(0);
                JSONObject delta=first.optJSONObject(single?"message":"delta");
                if(delta!=null&&!delta.isNull("content"))piece=delta.optString("content","");
                if(!first.isNull("finish_reason")){
                    String reason=first.optString("finish_reason");
                    if(reason.equals("length"))limited=true;
                    else if(!reason.equals("stop"))throw new Failure("模型未返回可直接使用的文本");
                    ended=true;
                }
            }else if(single&&chunk.has("content")){
                JSONArray parts=chunk.getJSONArray("content");
                for(int i=0;i<parts.length();i++){
                    JSONObject p=parts.getJSONObject(i);
                    if("text".equals(p.optString("type")))piece+=p.optString("text","");
                }
                limited="max_tokens".equals(chunk.optString("stop_reason"));
            }else{
                String type=chunk.optString("type");
                JSONObject d=chunk.optJSONObject("delta");
                if("content_block_delta".equals(type)&&d!=null&&"text_delta".equals(d.optString("type")))piece=d.optString("text","");
                if("message_delta".equals(type)&&d!=null&&"max_tokens".equals(d.optString("stop_reason")))limited=true;
                if("message_stop".equals(type)){ended=true;break;}
            }
            if(!piece.isEmpty()){
                answer.append(piece);
                if(answer.length()>64000)throw new Failure("模型回复过长");
                publish.accept(answer.toString());
            }
            if(single){ended=true;break;}
        }
        if(!ended)throw new Failure("模型连接中断，已保留收到的部分");
        String result=answer.toString().trim();
        if(result.isEmpty())throw new Failure("没有收到可读的模型回复");
        return limited?result+"\n\n（模型已达输出上限）":result;
    }
}
