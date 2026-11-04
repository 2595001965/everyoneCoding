import java.net.URI;
import javax.net.ssl.HttpsURLConnection;
class Probe {
 public static void main(String[] args) throws Exception {
  var c=(HttpsURLConnection)URI.create(args[0]).toURL().openConnection();
  c.setConnectTimeout(15000); c.setReadTimeout(15000);
  System.out.println("http="+c.getResponseCode()); c.disconnect();
 }
}
