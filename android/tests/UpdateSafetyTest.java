package app.chat.mobile;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.zip.*;

/** Host JVM tests of archive boundaries. No network or production chat writes. */
public final class UpdateSafetyTest {
    static int checks;
    static void assertTrue(boolean value,String message){checks++;if(!value)throw new AssertionError(message);}
    static byte[] zip(String... entries)throws IOException{
        ByteArrayOutputStream output=new ByteArrayOutputStream();
        try(ZipOutputStream z=new ZipOutputStream(output)){
            for(String name:entries){z.putNextEntry(new ZipEntry(name));if(!name.endsWith("/"))z.write("test".getBytes(StandardCharsets.UTF_8));z.closeEntry();}
        }return output.toByteArray();
    }
    static void reject(Path root,String... paths)throws IOException{
        File out=root.resolve("case-"+checks).toFile();
        try{UpdateManager.extract(zip(paths),out,"repo-abc");throw new AssertionError("Accepted unsafe archive");}
        catch(IOException expected){checks++;}
    }
    public static void main(String[] args)throws Exception{
        for(String path:new String[]{"index.html","assets/icons/logo.png","js/calling/ringing.js"})assertTrue(UpdateManager.safePath(path),path);
        for(String path:new String[]{"../outside","x/../../outside","/absolute","C:/outside","x\\outside","x//b","x/./b","x/a.","x/a ","x/\u0000a"})assertTrue(!UpdateManager.safePath(path),path);
        Path root=Files.createTempDirectory("chat-updater-test-");
        try{
            File valid=root.resolve("valid").toFile();UpdateManager.extract(zip("repo-abc/","repo-abc/index.html","repo-abc/js/","repo-abc/js/app.js"),valid,"repo-abc");
            assertTrue(new File(valid,"js/app.js").isFile(),"Nested files extracted");
            reject(root,"repo-abc/../outside");reject(root,"other/index.html");reject(root,"repo-abc/a","repo-abc/A");reject(root,"repo-abc/a\\outside");reject(root,"repo-abc/index.html","repo-abc/index.html/child");
            assertTrue(!root.resolve("outside").toFile().exists(),"No path escaped staging");
        }finally{UpdateManager.delete(root.toFile());}
        System.out.println("PASS: "+checks+" update/archive boundary checks");
    }
}
