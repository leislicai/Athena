package cn.athena.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONArray;
import org.json.JSONObject;

/** Local inference or explicit HTTPS credentials. Never use or copy a Mac profile. */
final class Models {
    static final String LOCAL="local", OPENAI="openai", ANTHROPIC="anthropic";
    private static final String ALIAS="athena.personal.providers.v1";
    final SharedPreferences prefs;

    Models(Context ctx){prefs=ctx.getSharedPreferences("models",0);}
    static final class Route {
        final String id,name,model,base,protocol,mask,state;
        Route(String id,String name,String model,String base,String protocol,String mask,String state){
            this.id=id;this.name=name;this.model=model;this.base=base;this.protocol=protocol;this.mask=mask;this.state=state;
        }
        boolean online(){return !LOCAL.equals(id);}
        String label(){return online()?model:"本机 Qwen3";}
        String host(){return online()?URI.create(base).getHost():"本机";}
        String endpoint(){return base+(ANTHROPIC.equals(protocol)?"/messages":"/chat/completions");}
    }
    static final Route ON_DEVICE=new Route(LOCAL,"本机模型",OfflineModel.MODEL,"","local","","可离线使用");
    Route current(){
        String id=prefs.getString("current",LOCAL);
        for(Route r:list())if(r.id.equals(id))return r;
        if(!LOCAL.equals(id))throw new IllegalArgumentException("原模型不可用，请重新选择");
        return ON_DEVICE;
    }
    List<Route> list(){
        List<Route> result=new ArrayList<>();result.add(ON_DEVICE);
        try{
            JSONArray a=new JSONArray(prefs.getString("providers","[]"));
            for(int i=0;i<a.length();i++){
                JSONObject v=a.getJSONObject(i);
                String id=v.getString("id");
                result.add(new Route(id,v.getString("name"),v.getString("model"),v.getString("base"),
                        v.getString("protocol"),v.getString("mask"),prefs.getString("state."+id,"已配置")));
            }
        }catch(Exception e){throw new IllegalArgumentException("无法读取模型设置");}
        return result;
    }
    void select(Route r){prefs.edit().putString("current",r.id).apply();}
    void status(Route r,String state){if(r.online())prefs.edit().putString("state."+r.id,state).apply();}
    static String address(String base,String kind){
        try{
            URI u=new URI(base.trim());
            if(!"https".equalsIgnoreCase(u.getScheme())||u.getHost()==null||u.getUserInfo()!=null||
                    u.getRawQuery()!=null||u.getRawFragment()!=null||u.getPort()>65535||u.getPort()==0)
                throw new Exception();
            if(!OPENAI.equals(kind)&&!ANTHROPIC.equals(kind))throw new Exception();
            String out=u.normalize().toASCIIString().replaceAll("/+$","");
            return out.replaceFirst(ANTHROPIC.equals(kind)?"/messages$":"/chat/completions$","");
        }catch(Exception e){throw new IllegalArgumentException("请填写 HTTPS 基础地址，不含账号、查询参数或密钥");}
    }
    static String mask(String text){
        if(text.length()>=16)return text.substring(0,5)+"••••••••"+text.substring(text.length()-4);
        if(text.length()>=8)return "••••••••"+text.substring(text.length()-2);
        return "••••••••";
    }
    private static synchronized SecretKey key(boolean create)throws Exception{
        KeyStore ks=KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if(ks.containsAlias(ALIAS))return (SecretKey)ks.getKey(ALIAS,null);
        if(!create)throw new IllegalStateException();
        KeyGenerator g=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return g.generateKey();
    }
    private static String encoded(byte[] bytes){return Base64.encodeToString(bytes,Base64.NO_WRAP);}
    private static byte[] scope(String id,String base,String protocol){return (id+"\n"+base+"\n"+protocol).getBytes(StandardCharsets.UTF_8);}
    Route save(Route old,String name,String model,String address,String protocol,String secret){
        String base=address(address,protocol);
        String id=old==null?UUID.randomUUID().toString():old.id;
        String title=Rules.required(name,50),tag=Rules.required(model,140);
        secret=secret.trim();
        if(secret.isEmpty()&&(old==null||!old.base.equals(base)||!old.protocol.equals(protocol)))
            throw new IllegalArgumentException("首次配置或更换地址、协议时需要重新输入密钥");
        if(!secret.isEmpty()&&(!secret.matches("[!-~]+")||secret.length()>4096))
            throw new IllegalArgumentException("密钥格式有误，请检查空格或换行");
        try{
            SharedPreferences.Editor edit=prefs.edit();
            String display;
            if(!secret.isEmpty()){
                Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");cipher.init(Cipher.ENCRYPT_MODE,key(true));
                cipher.updateAAD(scope(id,base,protocol));
                String content=encoded(cipher.getIV())+"."+encoded(cipher.doFinal(secret.getBytes(StandardCharsets.UTF_8)));
                edit.putString("key."+id,content);display=mask(secret);
            }else display=old.mask;
            JSONArray list=without(id);
            list.put(new JSONObject().put("id",id).put("name",title).put("model",tag).put("base",base)
                    .put("protocol",protocol).put("mask",display));
            edit.putString("providers",list.toString()).remove("state."+id).apply();
            return new Route(id,title,tag,base,protocol,display,"已配置");
        }catch(Exception e){throw new IllegalArgumentException("设备未能安全保存模型配置，请检查系统密钥库");}
    }
    String secret(Route r){
        try{
            String[] parts=prefs.getString("key."+r.id,"").split("\\.");
            Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE,key(false),new GCMParameterSpec(128,Base64.decode(parts[0],Base64.NO_WRAP)));
            cipher.updateAAD(scope(r.id,r.base,r.protocol));
            return new String(cipher.doFinal(Base64.decode(parts[1],Base64.NO_WRAP)),StandardCharsets.UTF_8);
        }catch(Exception e){throw new IllegalArgumentException("请重新配置此服务商的密钥");}
    }
    private JSONArray without(String id)throws Exception{
        JSONArray old=new JSONArray(prefs.getString("providers","[]")),result=new JSONArray();
        for(int i=0;i<old.length();i++)if(!old.getJSONObject(i).getString("id").equals(id))result.put(old.get(i));
        return result;
    }
    void remove(Route r){
        if(!r.online())return;
        try{
            SharedPreferences.Editor e=prefs.edit().putString("providers",without(r.id).toString()).remove("key."+r.id).remove("state."+r.id);
            if(r.id.equals(prefs.getString("current",LOCAL)))e.putString("current",LOCAL);
            e.apply();
        }catch(Exception ex){throw new IllegalArgumentException("未能移除该连接");}
    }
}
