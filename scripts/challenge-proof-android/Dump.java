package com.skatequest.qa.hierarchy;

import android.app.Activity;
import android.app.Instrumentation;
import android.app.UiAutomation;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.os.Bundle;
import android.os.SystemClock;
import android.graphics.Rect;
import android.util.Base64;
import android.util.Xml;
import android.view.accessibility.AccessibilityNodeInfo;
import org.xmlpull.v1.XmlSerializer;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;

/** Test-only read-only accessibility probe. No input, storage, or network access. */
public final class Dump extends Instrumentation {
    private String nonce;
    @Override public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        nonce = arguments == null ? null : arguments.getString("nonce");
        start();
    }
    @Override public void onStart() {
        Bundle out = new Bundle();
        try {
            if (nonce == null || !nonce.matches("[a-f0-9]{32}"))
                throw new IllegalArgumentException("Missing request nonce");
            UiAutomation automation = getUiAutomation();
            if (automation == null) throw new IllegalStateException("UiAutomation unavailable");
            AccessibilityServiceInfo info = automation.getServiceInfo();
            info.flags |= AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS
                        | AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS;
            automation.setServiceInfo(info);
            AccessibilityNodeInfo root = null;
            for (int i = 0; i < 12 && root == null; i++) {
                root = automation.getRootInActiveWindow();
                if (root == null) SystemClock.sleep(250);
            }
            if (root == null) throw new IllegalStateException("No active accessibility root");
            StringWriter writer = new StringWriter();
            XmlSerializer xml = Xml.newSerializer();
            xml.setOutput(writer);
            xml.startDocument("UTF-8", true);
            xml.startTag(null, "hierarchy");
            emit(xml, root);
            xml.endTag(null, "hierarchy");
            xml.endDocument();
            root.recycle();
            byte[] tree = writer.toString().getBytes(StandardCharsets.UTF_8);
            if (tree.length > 240000) throw new IllegalStateException("Hierarchy too large");
            out.putString("nonce", nonce);
            out.putString("tree64", Base64.encodeToString(tree, Base64.NO_WRAP));
            finish(Activity.RESULT_OK, out);
        } catch (Exception e) {
            // Only error type appears in shell logs; never include input fields.
            out.putString("probe_error", e.getClass().getSimpleName());
            finish(Activity.RESULT_CANCELED, out);
        }
    }
    private static String safe(CharSequence input) {
        if (input == null) return "";
        StringBuilder s = new StringBuilder();
        for (int i=0; i<input.length();) {
            int cp = Character.codePointAt(input, i);
            i += Character.charCount(cp);
            if (cp == 9 || cp == 10 || cp == 13 || (cp >= 0x20 && cp <= 0xD7FF)
                    || (cp >= 0xE000 && cp <= 0xFFFD) || (cp >= 0x10000 && cp <= 0x10FFFF))
                s.appendCodePoint(cp);
            else s.append('\uFFFD');
        }
        return s.toString();
    }
    private static void attr(XmlSerializer xml, String key, CharSequence value) throws Exception {
        xml.attribute(null, key, safe(value));
    }
    private static void flag(XmlSerializer xml, String key, boolean value) throws Exception {
        xml.attribute(null,key,Boolean.toString(value));
    }
    private static void emit(XmlSerializer xml, AccessibilityNodeInfo n) throws Exception {
        // Include only native accessibility nodes marked visible to the user.
        if (!n.isVisibleToUser()) return;
        Rect b = new Rect();
        n.getBoundsInScreen(b);
        xml.startTag(null,"node");
        attr(xml,"text",n.getText());
        attr(xml,"resource-id",n.getViewIdResourceName());
        attr(xml,"class",n.getClassName());
        attr(xml,"package",n.getPackageName());
        attr(xml,"content-desc",n.getContentDescription());
        attr(xml,"hint",n.getHintText());
        attr(xml,"bounds",b.toShortString());
        flag(xml,"clickable",n.isClickable());
        flag(xml,"enabled",n.isEnabled());
        flag(xml,"focused",n.isFocused());
        flag(xml,"password",n.isPassword());
        flag(xml,"selected",n.isSelected());
        flag(xml,"visible-to-user",true);
        for (int i=0;i<n.getChildCount();i++) {
            AccessibilityNodeInfo child=n.getChild(i);
            if (child!=null) {
                try { emit(xml,child); }
                finally { child.recycle(); }
            }
        }
        xml.endTag(null,"node");
    }
}
