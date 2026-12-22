package cn.athena.mobile;

/** A transcript never owns the send action. A changed field requires a second choice. */
final class VoiceDraft {
    final int start,end;
    final String original;
    VoiceDraft(String text,int left,int right){
        original=text;
        start=left<0||right<0?text.length():Math.min(text.length(),Math.min(left,right));
        end=left<0||right<0?text.length():Math.min(text.length(),Math.max(left,right));
    }
    boolean conflict(String now,boolean edited,boolean composing){
        return edited||composing||!original.equals(now);
    }
    String apply(String now,String text,boolean append,int max){
        if(!append&&!original.equals(now))throw new IllegalArgumentException("草稿有改动，请确认是否追加");
        String result=append?now+text:now.substring(0,start)+text+now.substring(end);
        if(result.length()>max)throw new IllegalArgumentException("草稿过长，先缩短文字再追加");
        return result;
    }
}
