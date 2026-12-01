package app.chat.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.regex.*;
import java.util.zip.*;

/** The desktop release channel, pinned to an immutable commit, with atomic local activation. */
final class UpdateManager {
    static final String OWNER="dowsy456", PREFIX="christianlumen";
    static final long MAX_ZIP=150L*1024*1024, MAX_CONTENT=500L*1024*1024;
    final Context context;
    final File releases;
    final SharedPreferences prefs;
    volatile File active, pending;
    final long bundledRevision;
    UpdateManager(Context c) {
        context=c;releases=new File(c.getFilesDir(),"releases");releases.mkdirs();prefs=c.getSharedPreferences("releases",0);
        long revision=0;
        try{revision=new JSONObject(new String(readStream(c.getAssets().open("web/build-info.json"),65536),StandardCharsets.UTF_8)).optLong("mobileRevision");}catch(Exception ignored){}
        bundledRevision=revision;
        File candidate=cached(prefs.getString("active",""));
        if(candidate!=null && valid(candidate,bundledRevision))active=candidate;
        if(prefs.getBoolean("bootPending",false))rollbackUnconfirmed();
        File next=cached(prefs.getString("pending",""));
        if(next!=null && !next.getName().equals(prefs.getString("failed","")) && valid(next,Math.max(bundledRevision,revision(active)))){active=next;prefs.edit().putString("active",next.getName()).putBoolean("bootPending",true).remove("pending").apply();}
    }
    File cached(String name){if(!name.matches("[0-9]+-[a-f0-9]{40}"))return null;return new File(releases,name);}
    static boolean safePath(String path) {
        if(path==null||path.isEmpty()||path.startsWith("/")||path.indexOf('\\')>=0||path.indexOf(':')>=0)return false;
        for(String part:path.split("/",-1))if(part.isEmpty()||part.equals(".")||part.equals("..")||part.endsWith(".")||part.endsWith(" ")||part.matches(".*[\\x00-\\x1f].*"))return false;
        return true;
    }
    byte[] read(String path)throws IOException {
        if(!safePath(path))throw new IOException("Unsafe path");
        File root=active;
        if(root==null)return readStream(context.getAssets().open("web/"+path),MAX_CONTENT);
        File f=new File(root,path);if(!f.getCanonicalPath().startsWith(root.getCanonicalPath()+File.separator)||!f.isFile())throw new FileNotFoundException(path);
        return readStream(new FileInputStream(f),MAX_CONTENT);
    }
    static byte[] readStream(InputStream stream,long limit)throws IOException{
        try(InputStream in=stream;ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] buffer=new byte[32768];int n;long total=0;
            while((n=in.read(buffer))!=-1){total+=n;if(total>limit)throw new IOException("File exceeds size limit");out.write(buffer,0,n);}return out.toByteArray();
        }
    }
    static byte[] fetch(String url,long limit)throws IOException {
        URL current=new URL(url);
        for(int redirects=0;redirects<5;redirects++){
            if(!"https".equals(current.getProtocol()))throw new IOException("Insecure update redirect");
            HttpURLConnection connection=(HttpURLConnection)current.openConnection();
            connection.setConnectTimeout(12000);connection.setReadTimeout(20000);connection.setInstanceFollowRedirects(false);connection.setUseCaches(false);
            connection.setRequestProperty("User-Agent","ChatApp-Android/1");connection.setRequestProperty("Cache-Control","no-cache");
            connection.setRequestProperty("Accept",current.getHost().equals("api.github.com")?"application/vnd.github+json":"*/*");
            int status=connection.getResponseCode();
            if(status>=300&&status<400){String location=connection.getHeaderField("Location");connection.disconnect();current=new URL(current,location);continue;}
            try{
                if(status!=200)throw new IOException("Update server HTTP "+status);
                if(connection.getContentLengthLong()>limit)throw new IOException("Update exceeds size limit");
                return readStream(connection.getInputStream(),limit);
            }finally{connection.disconnect();}
        }
        throw new IOException("Too many update redirects");
    }
    static JSONObject json(String url)throws Exception{return new JSONObject(new String(fetch(url,5*1024*1024),StandardCharsets.UTF_8));}
    boolean checkForUpdate()throws Exception{
        TreeMap<Long,String> repositories=new TreeMap<>(Collections.reverseOrder());
        boolean complete=false;
        for(int page=1;page<=100;page++){
            JSONArray rows=new JSONArray(new String(fetch("https://api.github.com/users/"+OWNER+"/repos?per_page=100&page="+page+"&sort=full_name&direction=asc&fresh="+System.currentTimeMillis(),5*1024*1024),StandardCharsets.UTF_8));
            for(int i=0;i<rows.length();i++){
                JSONObject row=rows.getJSONObject(i);String name=row.optString("name");
                if(!row.optJSONObject("owner").optString("login").equalsIgnoreCase(OWNER))continue;
                if(!name.matches(PREFIX+"(0|[1-9][0-9]*)"))continue;
                try{long index=Long.parseLong(name.substring(PREFIX.length()));if(index<=9007199254740991L)repositories.put(index,row.optString("default_branch","main"));}catch(NumberFormatException ignored){}
            }
            if(rows.length()<100){complete=true;break;}
        }
        if(!complete)throw new IOException("Repository discovery limit exceeded");
        long minimum=Math.max(bundledRevision,revision(active));
        for(Map.Entry<Long,String> repo:repositories.entrySet()){
            String name=PREFIX+repo.getKey();
            JSONObject commit=json("https://api.github.com/repos/"+OWNER+"/"+name+"/commits/"+URLEncoder.encode(repo.getValue(),"UTF-8")+"?fresh="+System.currentTimeMillis());
            String sha=commit.optString("sha");if(!sha.matches("[a-fA-F0-9]{40}"))continue;sha=sha.toLowerCase(Locale.ROOT);
            JSONObject marker;
            try{marker=json("https://raw.githubusercontent.com/"+OWNER+"/"+name+"/"+sha+"/build-info.json");}catch(IOException e){if(e.getMessage().contains("404"))continue;throw e;}
            if(marker.optInt("nativeBridge")!=1)continue;
            if(marker.optLong("mobileRevision")<minimum)return false;
            String identity=repo.getKey()+"-"+sha;
            if(identity.equals(prefs.getString("failed","")))return false;
            if(active!=null&&active.getName().equals(identity))return false;
            File destination=new File(releases,identity);
            if(!valid(destination,minimum)){
                byte[] bytes=fetch("https://codeload.github.com/"+OWNER+"/"+name+"/zip/"+sha,MAX_ZIP);
                File staging=new File(releases,"staging-"+UUID.randomUUID());
                try{
                    extract(bytes,staging,name+"-"+sha);
                    if(!valid(staging,minimum))throw new IOException("The release is missing required app files");
                    if(destination.exists())delete(destination);
                    if(!staging.renameTo(destination))throw new IOException("Could not install update");
                }finally{if(staging.exists())delete(staging);}
            }
            pending=destination;prefs.edit().putString("pending",destination.getName()).apply();return true;
        }
        return false;
    }
    boolean hasPending(){return pending!=null;}
    synchronized boolean activatePending(){if(pending==null)return false;active=pending;pending=null;prefs.edit().putString("active",active.getName()).putBoolean("bootPending",true).remove("pending").apply();return true;}
    synchronized void markReady(){SharedPreferences.Editor e=prefs.edit().putBoolean("bootPending",false);if(active!=null)e.putString("good",active.getName());else e.remove("good");e.apply();}
    synchronized boolean rollbackUnconfirmed(){
        if(!prefs.getBoolean("bootPending",false))return false;
        String failed=prefs.getString("active","");File good=cached(prefs.getString("good",""));
        active=good!=null&&valid(good,bundledRevision)?good:null;
        SharedPreferences.Editor e=prefs.edit().putBoolean("bootPending",false).putString("failed",failed);
        if(active==null)e.remove("active");else e.putString("active",active.getName());e.apply();return true;
    }
    static long revision(File dir){try{return new JSONObject(new String(readStream(new FileInputStream(new File(dir,"build-info.json")),65536),StandardCharsets.UTF_8)).optLong("mobileRevision");}catch(Exception e){return 0;}}
    static boolean valid(File dir,long minimum){
        if(dir==null||!dir.isDirectory())return false;
        try{
            JSONObject marker=new JSONObject(new String(readStream(new FileInputStream(new File(dir,"build-info.json")),65536),StandardCharsets.UTF_8));
            if(marker.optInt("nativeBridge")!=1||marker.optLong("mobileRevision")<minimum)return false;
            String html=new String(readStream(new FileInputStream(new File(dir,"index.html")),5*1024*1024),StandardCharsets.UTF_8);
            if(!html.toLowerCase(Locale.ROOT).contains("<html")||!html.toLowerCase(Locale.ROOT).contains("<body"))return false;
            HashSet<String> refs=new HashSet<>();
            Matcher tags=Pattern.compile("<(?:script|link)\\b[^>]*>",Pattern.CASE_INSENSITIVE).matcher(html);
            while(tags.find()){
                String tag=tags.group();if(tag.toLowerCase(Locale.ROOT).startsWith("<link")&&!tag.matches("(?is).*rel\\s*=\\s*['\"]stylesheet['\"].*"))continue;
                Matcher attributes=Pattern.compile("(?:src|href)\\s*=\\s*['\"]([^'\"]+)['\"]",Pattern.CASE_INSENSITIVE).matcher(tag);
                if(attributes.find())refs.add(attributes.group(1));
            }
            File manifest=new File(dir,"js/module-manifest.js");
            if(manifest.isFile()){
                String code=new String(readStream(new FileInputStream(manifest),1024*1024),StandardCharsets.UTF_8);
                Matcher m=Pattern.compile("['\"]?src['\"]?\\s*:\\s*['\"]([^'\"]+)['\"]").matcher(code);while(m.find())refs.add(m.group(1));
            }
            for(String ref:refs){
                if(ref.matches("(?i)^(?:[a-z][a-z0-9+.-]*:|//|#).*$"))continue;
                String relative=URLDecoder.decode(ref.split("[?#]",2)[0],"UTF-8").replaceFirst("^\\./","").replaceFirst("^/+","");
                if(!safePath(relative)||!new File(dir,relative).isFile())return false;
            }
            return true;
        }catch(Exception e){return false;}
    }
    static void extract(byte[] bytes,File destination,String expected)throws IOException{
        if(!destination.mkdir())throw new IOException("Cannot create staging directory");
        HashSet<String> paths=new HashSet<>();long total=0;int count=0;
        try(ZipInputStream zip=new ZipInputStream(new ByteArrayInputStream(bytes))){
            ZipEntry entry;byte[] buffer=new byte[32768];
            while((entry=zip.getNextEntry())!=null){
                if(++count>10000)throw new IOException("Too many update files");
                String full=entry.getName(),path=full.endsWith("/")?full.substring(0,full.length()-1):full;
                if(!safePath(path)||!path.startsWith(expected+"/")&&!path.equals(expected))throw new IOException("Unsafe archive path");
                if(path.equals(expected)){if(!entry.isDirectory())throw new IOException("Invalid archive root");continue;}
                String relative=path.substring(expected.length()+1);
                if(!paths.add(relative.toLowerCase(Locale.ROOT)))throw new IOException("Duplicate update file");
                File target=new File(destination,relative);
                if(!target.getCanonicalPath().startsWith(destination.getCanonicalPath()+File.separator))throw new IOException("Archive escaped destination");
                if(entry.isDirectory()){if(!target.mkdirs()&&!target.isDirectory())throw new IOException("Cannot create update folder");continue;}
                if(!target.getParentFile().mkdirs()&&!target.getParentFile().isDirectory())throw new IOException("Cannot create update folder");
                try(OutputStream out=new FileOutputStream(target)){int n;while((n=zip.read(buffer))!=-1){total+=n;if(total>MAX_CONTENT)throw new IOException("Extracted update too large");out.write(buffer,0,n);}}
                zip.closeEntry();
            }
        }
    }
    static void delete(File file)throws IOException{
        if(file.isDirectory()){File[] children=file.listFiles();if(children!=null)for(File child:children)delete(child);}
        if(!file.delete())throw new IOException("Could not remove staging data");
    }
}
