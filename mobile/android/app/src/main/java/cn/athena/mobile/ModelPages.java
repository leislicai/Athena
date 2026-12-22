package cn.athena.mobile;

import android.text.InputType;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

final class ModelPages extends Ui {
    private static final ExecutorService PROBE=Executors.newSingleThreadExecutor();
    private boolean checking;
    ModelPages(MainActivity a){super(a);}
    void chooser(){
        LinearLayout p=a.sheet("选择模型");
        longList(p);
        gap(p,12);
        add(p,soft("模型与连接",()->a.push("models",0)));
    }
    private void longList(LinearLayout p){
        Models.Route active=a.models.current();
        LinearLayout list=add(p,group());
        for(Models.Route m:a.models.list()){
            option(list,m.id.equals(active.id)?R.drawable.ic_ok:R.drawable.ic_spark,m.label(),
                    m.online()?m.host()+" · "+m.state:"手机离线推理 · 不发送数据",()->select(m));
        }
    }
    private void select(Models.Route m){
        if(Assistant.active()!=null){a.toast("等本次回复结束后再切换");return;}
        Runnable activate=()->{a.models.select(m);a.closeSheet();a.refresh();a.toast("当前使用 "+m.label());};
        if(!m.online()){activate.run();return;}
        a.confirm("使用 "+m.name+"？","当前模型会用于所有对话和工作。发送前会列出交给 "+m.host()+" 的文字。可能产生服务商费用。","选择模型",activate);
    }
    void models(){
        top("模型与连接","对话和工作共用");topIcon(R.drawable.ic_plus,"添加连接",this::addModel);
        LinearLayout p=a.body;
        Models.Route m=a.models.current();
        LinearLayout box=add(p,panel());
        fit(box,tag("当前模型",teal,tealTint));gap(box,9);add(box,title(m.label()));gap(box,6);
        add(box,small(m.online()?m.host()+" · "+m.state:
                OfflineModel.MODEL+" · CPU · 4096 上下文\n"+(OfflineModel.ready(a)?"本机资源已就绪":"首次提问时会解包约 "+OfflineModel.unpackSize()+"，无需网络")));
        gap(box,10);add(box,soft("切换模型",this::chooser));
        section(p,"可用模型");
        LinearLayout list=add(p,group());
        option(list,R.drawable.ic_spark,"本机 Qwen3","适合简短问答、改写和清单。结果可能有误。",()->select(Models.ON_DEVICE));
        for(Models.Route route:a.models.list())if(route.online())
            option(list,R.drawable.ic_desktop,route.name+" · "+route.model,route.host()+"\n"+route.mask+" · "+route.state,()->detail(route));
        gap(p,14);add(p,action("添加模型连接",this::addModel));gap(p,12);
        add(p,hint("仅支持 HTTPS。密钥通过 Android 系统密钥库加密后保存在本机。不会读取 Mac 上的连接或登录凭据。"));
        section(p,"本机存储");
        long bytes=OfflineModel.cachedBytes(a);
        add(p,small(OfflineModel.MODEL+" · 语音和对话模型已内置。"+(bytes==0?"尚未解包。":"当前及旧版解包副本共占用 "+android.text.format.Formatter.formatFileSize(a,bytes)+"。")));
        if(bytes>0){gap(p,8);add(p,soft("清理解包副本",this::clearCopies));}
    }
    private void clearCopies(){
        if(Assistant.active()!=null){a.toast("请先结束当前请求");return;}
        a.confirm("清理解包副本？","将移除两个版本在本机解包的模型副本，包括中断的解包文件。对话、工作、资料和连接设置会保留。下次本机提问会从安装包重新解包。","确认清理",()->{
            PROBE.execute(()->{
                boolean ok=OfflineModel.clearCopies(a);
                a.handler.post(()->{
                    if(a.isDestroyed()||a.isFinishing())return;
                    if(a.route().page.equals("models")&&a.sheet==null)a.refresh();
                    a.toast(ok?"已清理解包副本":"清理未完成，请在回复结束后重试");
                });
            });
        });
    }
    private void addModel(){
        LinearLayout p=a.sheet("添加模型连接"),g=add(p,group());
        option(g,R.drawable.ic_spark,"DeepSeek","OpenAI 兼容协议",()->edit(null,"DeepSeek","deepseek-chat","https://api.deepseek.com/v1",Models.OPENAI));
        option(g,R.drawable.ic_spark,"OpenAI","Chat Completions",()->edit(null,"OpenAI","gpt-4.1-mini","https://api.openai.com/v1",Models.OPENAI));
        option(g,R.drawable.ic_desktop,"自定义 OpenAI 兼容服务","使用自己的 HTTPS 接口",()->edit(null,"","","https://",Models.OPENAI));
        option(g,R.drawable.ic_desktop,"Anthropic 兼容服务","Messages API",()->edit(null,"Anthropic","","https://api.anthropic.com/v1",Models.ANTHROPIC));
    }
    private void edit(Models.Route old,String title,String model,String address,String kind){
        if(Assistant.active()!=null){a.toast("有请求正在执行，请稍后再试");return;}
        LinearLayout p=a.sheet(old==null?"配置连接":"编辑连接");
        a.sheet.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
        add(p,small("连接名称"));gap(p,5);EditText name=add(p,field("如 工作模型",title,50,1));gap(p,9);
        add(p,small("接口基础地址 · "+(kind.equals(Models.ANTHROPIC)?"Anthropic":"OpenAI 兼容")));
        gap(p,5);EditText base=add(p,field("https://example.com/v1",address,420,1));gap(p,9);
        add(p,small("模型 ID"));gap(p,5);EditText tag=add(p,field("服务商提供的模型 ID",model,140,1));gap(p,9);
        add(p,small("API 密钥"));gap(p,5);
        EditText key=add(p,field(old==null?"输入密钥":"留空保留原密钥","",4096,1));
        key.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);
        key.setSaveEnabled(false);key.setImeOptions(android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        gap(p,10);add(p,hint("保存后可手动检查连接、选择为当前模型。更换地址需重新输入密钥。"));gap(p,14);
        add(p,action("仅保存到本机",()->{
            Models.Route saved=a.models.save(old,name.getText().toString(),tag.getText().toString(),
                base.getText().toString(),kind,key.getText().toString());
            key.setText("");a.closeSheet();a.refresh();detail(saved);
        }));
    }
    private void detail(Models.Route m){
        LinearLayout p=a.sheet(m.name);add(p,title(m.model));gap(p,8);
        add(p,small(m.base+"\n"+m.mask+" · "+m.state));gap(p,14);
        add(p,action("设为当前模型",()->select(m)));gap(p,12);
        LinearLayout list=add(p,group());
        option(list,R.drawable.ic_check,"检查连接",checking?"检查中…":"发送一条独立短请求",()->a.confirm(
            "检查模型连接？","将向 "+m.host()+" 发送“只回复 OK”。只使用这条测试文字，可能消耗少量额度。","检查",()->check(m)));
        option(list,R.drawable.ic_edit,"编辑连接",null,()->edit(m,m.name,m.model,m.base,m.protocol));
        option(list,R.drawable.ic_x,"移除连接","会移除该连接在本机的密钥",()->a.confirm("移除 "+m.name+"？",
                "已有对话和工作会保留。移除当前模型后，后续请求转为本机模型。","移除",()->{
                    if(Assistant.active()!=null||checking)throw new IllegalArgumentException("请先结束当前请求");
                    a.models.remove(m);a.closeSheet();a.refresh();
                }));
    }
    private void check(Models.Route m){
        if(checking){a.toast("正在检查连接");return;}
        checking=true;a.models.status(m,"检查中");a.closeSheet();a.refresh();
        PROBE.execute(()->{
            String state="连接正常";
            try{
                new OnlineModel().generate(a.models,m,Collections.singletonList(new String[]{"user","只回复 OK"}),12,()->false,s->{});
            }catch(Exception e){state=e instanceof OnlineModel.Failure?e.getMessage():"检查失败，请核对连接或密钥";}
            String info=state;
            a.handler.post(()->{
                checking=false;a.models.status(m,info);
                if(!a.isDestroyed()&&!a.isFinishing()){
                    if(a.route().page.equals("models")&&a.sheet==null)a.refresh();
                    a.toast(info);
                }
            });
        });
    }
    static String mode(MainActivity a){
        switch(a.local.getString("mode","smart")){
            case "native":return "原生模式";
            case "custom":return "自定义模式";
            default:return "智能协作";
        }
    }
    void lab(){
        top("Athena 实验室","对话方式");LinearLayout p=a.body;
        add(p,hint("当前使用"+mode(a)+"。模式影响后续对话，工作验收、文件和发送授权仍由你决定。"));
        section(p,"模式选择");LinearLayout group=add(p,group());
        choice(group,"smart","智能协作","可直接查看待办。需求不明确时先补充关键信息。");
        choice(group,"native","原生模式","直接交给当前模型回答，保留固定版本引用。");
        choice(group,"custom","自定义模式","选择是否主动澄清，按需启用并行分析。");
        if(a.local.getString("mode","smart").equals("custom")){
            section(p,"自定义选项");LinearLayout extra=add(p,group());
            toggle(extra,"clarify","主动澄清",true);
            toggle(extra,"fileCheck","核对提到的资料",true);
            toggle(extra,"team","允许并行分析",false);
            gap(p,10);add(p,small("开启后，可从对话的「＋」让两名助手分别提出步骤、核对风险，再由主助手汇总。在线模型并行请求，本机模型依次执行。每次共三轮推理，不调用外部工具。"));
        }
        section(p,"旁聊对照");add(p,para("选择同一个问题，让原生模式和智能协作分别回答。不会带入其他会话历史。可查看两份结果和用时。"));
        gap(p,12);add(p,soft("新开对照旁聊",()->{
            long c=db.newChat("旁聊对照 · "+timestamp(System.currentTimeMillis()));
            a.local.edit().putBoolean("compare."+c,true).apply();a.thread(c);
        }));
    }
    private void choice(LinearLayout p,String key,String label,String desc){
        option(p,a.local.getString("mode","smart").equals(key)?R.drawable.ic_ok:R.drawable.ic_spark,
                label,desc,()->{a.local.edit().putString("mode",key).apply();a.refresh();});
    }
    private void toggle(LinearLayout p,String key,String label,boolean initial){
        boolean on=a.local.getBoolean(key,initial);
        option(p,on?R.drawable.ic_ok:R.drawable.ic_plus,label,on?"已开启":"未开启",()->{
            a.local.edit().putBoolean(key,!on).apply();a.refresh();
        });
    }
    void licenses(){
        top("组件与许可",null);
        try{
            for(String name:new String[]{"NOTICE","FunASR-LICENSE","Sherpa-LICENSE","Silero-LICENSE","ORT-LICENSE","llama-LICENSE"}){
                try(InputStream in=a.getAssets().open("licenses/"+name+".txt")){
                    String body=new String(TextFiles.readBytes(in,65536),StandardCharsets.UTF_8);
                    section(a.body,name);add(a.body,small(body)).setTextIsSelectable(true);
                }
            }
        }catch(Exception e){add(a.body,small("许可文件不可用"));}
    }
}
