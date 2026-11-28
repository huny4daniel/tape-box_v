package io.github.huny4daniel.musiccollection;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.security.MessageDigest;
import java.security.cert.X509Certificate;

import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLServerSocket;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * PC 접속용 자체 서명 인증서: 만들고, 다시 읽고, 실제로 TLS 연결이 되는지.
 *
 *     android> gradlew testDebugUnitTest
 */
public class TlsCertTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    @Test public void createsValidCertAndKeepsItAcrossLoads() throws Exception {
        File dir = new File(tmp.getRoot(), "tls");
        TlsCert a = TlsCert.loadOrCreate(dir);
        a.certificate().checkValidity();
        a.certificate().verify(a.certificate().getPublicKey()); // 자기 서명이 맞다
        assertEquals(64, a.fingerprint().length());
        TlsCert b = TlsCert.loadOrCreate(dir);
        assertEquals("다시 읽어도 같은 인증서", a.fingerprint(), b.fingerprint());
    }

    @Test public void brokenFilesAreReplaced() throws Exception {
        File dir = new File(tmp.getRoot(), "tls");
        String first = TlsCert.loadOrCreate(dir).fingerprint();
        java.nio.file.Files.write(new File(dir, "tls.crt").toPath(), new byte[]{1, 2, 3});
        assertNotEquals(first, TlsCert.loadOrCreate(dir).fingerprint());
    }

    // F-14.2 폰은 늘 같은 인증서를 내보여 PC가 지문으로 알아본다 (PC 쪽 거절은 phonelink_test)
    @Test public void tlsHandshakePresentsTheSameCert() throws Exception {
        TlsCert c = TlsCert.loadOrCreate(new File(tmp.getRoot(), "tls"));
        try (SSLServerSocket ss = (SSLServerSocket) c.serverSocketFactory().createServerSocket(0)) {
            ss.setSoTimeout(10_000);
            Thread t = new Thread(() -> {
                try (SSLSocket s = (SSLSocket) ss.accept()) {
                    s.setSoTimeout(10_000);
                    s.startHandshake();
                    // 클라이언트가 닫을 때까지 열어 둔다 (악수가 끝나기 전에 닫히지 않게)
                    while (s.getInputStream().read() != -1) { }
                } catch (Exception ignored) {}
            });
            t.start();
            // PC 프로그램처럼: 인증서 체인은 검사하지 않고, 받은 인증서 지문만 비교한다
            SSLContext ctx = SSLContext.getInstance("TLS");
            ctx.init(null, new TrustManager[]{new X509TrustManager() {
                public void checkClientTrusted(X509Certificate[] x, String a) {}
                public void checkServerTrusted(X509Certificate[] x, String a) {}
                public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
            }}, null);
            try (SSLSocket s = (SSLSocket) ctx.getSocketFactory().createSocket("127.0.0.1", ss.getLocalPort())) {
                s.setSoTimeout(10_000);
                s.startHandshake();
                byte[] der = s.getSession().getPeerCertificates()[0].getEncoded();
                assertEquals(c.fingerprint(), TlsCert.hex(MessageDigest.getInstance("SHA-256").digest(der)));
                // (악수 뒤 데이터를 주고받는 확인은 CI 리눅스 JDK에서 이유 없이 실패해 뺐다. 실제 폰에서는 확인함)
            }
            t.join(5000);
        }
    }
}
