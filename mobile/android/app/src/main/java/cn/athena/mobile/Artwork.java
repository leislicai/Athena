package cn.athena.mobile;

import android.content.Context;
import android.graphics.*;
import android.view.View;

/** Athena's orbital mark drawn at device resolution. */
final class Artwork extends View {
    private final boolean orbit,dark;
    private final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final LinearGradient sphere=new LinearGradient(-30,-45,16,46,
        new int[]{0xffddc8ff,0xff8567bf,0xff443568,0xff1c2846},new float[]{0,.36f,.66f,1},Shader.TileMode.CLAMP);
    private final RadialGradient glow=new RadialGradient(32,26,54,
            new int[]{0xff82ebe1,0xba56bcca,0x0050a4bd},null,Shader.TileMode.CLAMP);
    private final Path star=new Path();
    public Artwork(Context c){this(c,false,false);}
    Artwork(Context c,boolean orbit,boolean dark){
        super(c);this.orbit=orbit;this.dark=dark;
        star.moveTo(0,-23);star.cubicTo(4,-6,6,-4,23,0);star.cubicTo(6,4,4,6,0,23);
        star.cubicTo(-4,6,-6,4,-23,0);star.cubicTo(-6,-4,-4,-6,0,-23);star.close();
    }
    @Override protected void onDraw(Canvas c){
        super.onDraw(c);
        float w=getWidth()-getPaddingLeft()-getPaddingRight(),h=getHeight()-getPaddingTop()-getPaddingBottom();
        c.translate(getPaddingLeft()+w/2,getPaddingTop()+h/2);
        float unit=Math.min(w/(orbit?204:100),h/(orbit?138:100));c.scale(unit,unit);
        if(orbit){
            paint.setShader(null);paint.setStyle(Paint.Style.STROKE);paint.setStrokeWidth(1.2f);
            paint.setColor(dark?0x99ad9bfb:0x99a593e2);
            c.save();c.rotate(23);c.drawOval(-94,-28,94,28,paint);c.restore();
            paint.setColor(0xa478bacc);c.save();c.rotate(-29);c.drawOval(-93,-29,93,29,paint);c.restore();
            paint.setStyle(Paint.Style.FILL);paint.setColor(0xffae96ee);c.drawCircle(-62,-42,4,paint);
            c.save();c.translate(64,-48);c.scale(.36f,.36f);c.drawPath(star,paint);c.restore();
            paint.setColor(0xff75c3ce);c.drawCircle(73,20,3.5f,paint);
        }
        paint.setStyle(Paint.Style.FILL);paint.setShader(sphere);c.drawCircle(0,0,47,paint);
        paint.setShader(null);paint.setColor(0x45252153);c.drawCircle(3,7,34,paint);
        paint.setShader(glow);c.drawCircle(0,0,47,paint);paint.setShader(null);
        paint.setColor(Color.WHITE);c.drawPath(star,paint);
        if(orbit){
            paint.setStyle(Paint.Style.STROKE);paint.setColor(0xadffffff);paint.setStrokeWidth(1.3f);
            c.save();c.rotate(-29);c.drawArc(-93,-29,93,29,35,90,false,paint);c.restore();
        }
    }
}
