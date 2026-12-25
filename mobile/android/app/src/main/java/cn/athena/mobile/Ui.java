package cn.athena.mobile;

import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.text.InputFilter;
import android.text.InputType;
import android.text.TextUtils;
import android.text.TextWatcher;
import android.text.Editable;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Locale;
import java.util.function.Consumer;

/** Small native widget vocabulary shared by all four navigation stacks. Sizes are dp and sp. */
class Ui {
    static final int FULL=-1, WRAP=-2;
    final MainActivity a;
    final Workspace db;
    final boolean dark;
    final int bg, card, ink, secondary, muted, line, light, violet, primary, accent, whiteOn,
            teal, tealTint, orange, orangeTint, danger, blue, blueTint;
    Ui(MainActivity activity){
        a=activity;db=a.db;
        dark=(a.getResources().getConfiguration().uiMode&Configuration.UI_MODE_NIGHT_MASK)==Configuration.UI_MODE_NIGHT_YES;
        bg=color(0xF7F8FC,0x16171E);card=color(0xFFFFFF,0x21232D);ink=color(0x202333,0xF2F2F7);
        secondary=color(0x50586E,0xCFD2DE);muted=color(0x667085,0xADB3C7);
        line=color(0xE2E5F0,0x393B4B);light=color(0xEFF1F7,0x2C2F3C);
        violet=color(0x6145A5,0xC7ABFF);primary=color(0x6748AA,0xBCA1F5);
        accent=color(0xF1EDFB,0x352E4E);whiteOn=color(0xFFFFFF,0x231638);
        teal=color(0x0C746E,0x82DED3);tealTint=color(0xE2F5F2,0x183B3A);
        orange=color(0x9B5915,0xFFCE8A);orangeTint=color(0xFFF3E1,0x412F22);
        danger=color(0xB73045,0xFFA0AD);blue=color(0x3364AA,0xABC9FF);blueTint=color(0xE8F0FF,0x253553);
    }
    private int color(int day,int night){return 0xff000000|(dark?night:day);}
    int dp(float v){return Math.round(a.getResources().getDisplayMetrics().density*v);}
    int size(int v){return v<=0?v:dp(v);}
    <V extends View> V pad(V v,int l,int t,int r,int b){v.setPadding(dp(l),dp(t),dp(r),dp(b));return v;}
    <V extends View> V add(LinearLayout p,V v,int w,int h,float weight){
        p.addView(v,new LinearLayout.LayoutParams(size(w),size(h),weight));return v;
    }
    <V extends View> V add(LinearLayout p,V v,int w,int h){return add(p,v,w,h,0);}
    <V extends View> V add(LinearLayout p,V v){return add(p,v,FULL,WRAP);}
    <V extends View> V fit(LinearLayout p,V v){return add(p,v,WRAP,WRAP);}
    <V extends View> V grow(LinearLayout p,V v){return add(p,v,0,WRAP,1);}
    void gap(LinearLayout p,int n){
        boolean row=p.getOrientation()==LinearLayout.HORIZONTAL;
        add(p,new View(a),row?n:1,row?1:n);
    }
    LinearLayout col(){LinearLayout v=new LinearLayout(a);v.setOrientation(LinearLayout.VERTICAL);return v;}
    LinearLayout row(){LinearLayout v=new LinearLayout(a);v.setGravity(Gravity.CENTER_VERTICAL);return v;}
    void divider(LinearLayout p){View v=new View(a);v.setBackgroundColor(line);p.addView(v,new LinearLayout.LayoutParams(FULL,1));}
    GradientDrawable round(int fill,int radius,int edge){
        GradientDrawable shape=new GradientDrawable();shape.setColor(fill);shape.setCornerRadius(dp(radius));
        if(edge!=0)shape.setStroke(Math.max(1,dp(.8f)),edge);return shape;
    }
    <V extends View> V tap(V v,String label,Runnable click){
        if(label!=null)v.setContentDescription(label);
        v.setFocusable(true);v.setClickable(true);
        v.setForeground(new RippleDrawable(ColorStateList.valueOf(dark?0x30ffffff:0x19684db0),null,round(Color.WHITE,15,0)));
        v.setOnClickListener(b->a.guard(click));return v;
    }
    TextView text(CharSequence s,float sp,int color,boolean bold){
        TextView t=new TextView(a);
        t.setText(s);t.setTextColor(color);t.setTextSize(TypedValue.COMPLEX_UNIT_SP,sp);
        t.setIncludeFontPadding(false);t.setLineSpacing(0,1.14f);
        t.setTypeface(Typeface.create("sans-serif", bold?Typeface.BOLD:Typeface.NORMAL));
        if(Build.VERSION.SDK_INT>=28)t.setFallbackLineSpacing(true);
        return t;
    }
    TextView limit(TextView t,int lines){t.setMaxLines(lines);t.setEllipsize(TextUtils.TruncateAt.END);return t;}
    TextView title(String s){return text(s,19,ink,true);}
    TextView para(String s){TextView t=text(s,15,secondary,false);t.setLineSpacing(dp(3),1.26f);return t;}
    TextView small(String s){return text(s,13,muted,false);}
    TextView tag(String label,int color,int wash){
        TextView v=pad(text(label,12,color,true),10,5,10,5);v.setBackground(round(wash,9,0));return v;
    }
    ImageView glyph(int id,int color){
        ImageView img=new ImageView(a);img.setImageResource(id);img.setColorFilter(color);
        img.setScaleType(ImageView.ScaleType.FIT_CENTER);img.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);return img;
    }
    View icon(int id,int color,String label,Runnable click){
        ImageView img=pad(glyph(id,color),12,12,12,12);
        img.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
        return tap(img,label,click);
    }
    ImageView tile(int id,int color,int wash){
        ImageView img=pad(glyph(id,color),9,9,9,9);img.setBackground(round(wash,12,0));return img;
    }
    LinearLayout panel(){
        LinearLayout v=pad(col(),16,16,16,16);v.setBackground(round(card,19,line));return v;
    }
    LinearLayout group(){
        LinearLayout v=col();v.setBackground(round(card,17,line));v.setPadding(1,1,1,1);return v;
    }
    TextView button(String label,Runnable click,boolean filled){
        TextView b=pad(text(label,15,filled?whiteOn:violet,true),12,12,12,12);
        b.setGravity(Gravity.CENTER);b.setMinHeight(dp(49));b.setBackground(round(filled?primary:accent,14,0));
        return tap(b,null,click);
    }
    TextView action(String label,Runnable click){return button(label,click,true);}
    TextView soft(String label,Runnable click){return button(label,click,false);}
    TextView link(String label,Runnable click){
        TextView b=pad(text(label,14,violet,true),7,10,7,10);b.setMinHeight(dp(48));b.setGravity(Gravity.CENTER);return tap(b,null,click);
    }
    LinearLayout pair(View left,View right){
        LinearLayout p=row();grow(p,left);gap(p,10);grow(p,right);return p;
    }
    LinearLayout item(int drawable,String name,String hint,Runnable click){
        LinearLayout p=pad(row(),14,13,12,13);p.setMinimumHeight(dp(56));
        if(drawable!=0){add(p,tile(drawable,violet,accent),36,36);gap(p,12);}
        LinearLayout body=grow(p,col());add(body,text(name,15,ink,true));
        if(hint!=null&&!hint.isEmpty()){gap(body,4);add(body,small(hint));}
        if(click!=null){gap(p,5);add(p,glyph(R.drawable.ic_right,muted),17,17);tap(p,null,click);}
        return p;
    }
    void option(LinearLayout p,int icon,String name,String hint,Runnable click){
        if(p.getChildCount()>0)divider(p);add(p,item(icon,name,hint,click));
    }
    TextView hint(String label){
        TextView v=pad(text(label,13,secondary,false),13,11,13,11);
        v.setBackground(round(light,13,0));v.setLineSpacing(dp(2),1.18f);return v;
    }
    void section(LinearLayout p,String title,int count){
        gap(p,21);LinearLayout r=add(p,row());fit(r,text(title,16,ink,true));
        if(count>=0){gap(r,7);fit(r,small(String.valueOf(count)));}gap(p,10);
    }
    void section(LinearLayout p,String title){section(p,title,-1);}
    void footer(View... views){
        a.footer.setVisibility(View.VISIBLE);a.footer.setBackgroundColor(card);divider(a.footer);
        LinearLayout box=add(a.footer,pad(col(),16,12,16,12));
        for(View v:views){if(box.getChildCount()>0)gap(box,9);add(box,v);}
    }
    LinearLayout top(String name,String subtitle){
        LinearLayout h=a.header;
        if(!a.rootPage())add(h,icon(R.drawable.ic_back,ink,"返回",a::back),48,48);
        else{
            View orb=tap(new Artwork(a,false,dark),"打开助手快捷面板",a::quick);pad(orb,8,8,8,8);
            add(h,orb,48,48);gap(h,4);
        }
        LinearLayout caption=grow(h,col());
        add(caption,limit(text(name,18,ink,true),1));
        if(subtitle!=null){gap(caption,2);add(caption,limit(text(subtitle,12,muted,false),1));}
        return h;
    }
    void topIcon(int icon,String label,Runnable onClick){add(a.header,icon(icon,ink,label,onClick),48,48);}
    void profile(){topIcon(R.drawable.ic_user,"我的",()->a.push("settings",0));}
    EditText field(String label,String value,int max,int lines){
        EditText e=new EditText(a);e.setTextColor(ink);e.setHintTextColor(muted);e.setTextSize(16);
        e.setHint(label);e.setContentDescription(label);e.setFilters(new InputFilter[]{new InputFilter.LengthFilter(max)});
        e.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            |InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS|(lines>1?InputType.TYPE_TEXT_FLAG_MULTI_LINE:0));
        e.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        if(lines==1)e.setSingleLine(true);
        else {e.setMinLines(Math.min(4,lines));e.setMaxLines(lines);e.setGravity(Gravity.TOP|Gravity.START);}
        e.setText(value);e.setSelection(e.length());e.setBackground(round(card,14,line));pad(e,14,12,14,12);
        e.setMinimumHeight(dp(48));return e;
    }
    void watch(EditText edit,Consumer<String> action){
        edit.addTextChangedListener(new TextWatcher(){
            public void onTextChanged(CharSequence s,int start,int before,int after){}
            public void beforeTextChanged(CharSequence s,int start,int count,int after){}
            public void afterTextChanged(Editable value){action.accept(value.toString());}
        });
    }
    String timestamp(long millis){return Instant.ofEpochMilli(millis).atZone(ZoneId.systemDefault())
        .format(DateTimeFormatter.ofPattern("M 月 d 日  HH:mm",Locale.CHINA));}
    void empty(LinearLayout p,int icon,String title,String body){
        LinearLayout v=add(p,pad(col(),15,26,15,24));v.setGravity(Gravity.CENTER_HORIZONTAL);
        add(v,tile(icon,violet,accent),45,45);gap(v,14);
        TextView h=add(v,text(title,17,ink,true));h.setGravity(Gravity.CENTER);gap(v,7);
        TextView b=add(v,para(body));b.setGravity(Gravity.CENTER);
    }
    static boolean matches(String s,String query){return s.toLowerCase(Locale.ROOT).contains(query.trim().toLowerCase(Locale.ROOT));}
}
