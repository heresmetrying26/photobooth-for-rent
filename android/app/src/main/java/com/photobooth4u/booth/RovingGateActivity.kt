package com.photobooth4u.booth

import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

/**
 * Entry gate for the standalone "Roving DSLR Bridge" phone app (com.photobooth4u.rovingbridge).
 *
 * The photographer enters the customer's normal rental / lifetime code once (needs Wi-Fi). The server
 * issues a roving-only licence that does NOT take a booth device slot (see /api/license, rovingCompanion),
 * and the app then keeps working offline, renewing quietly whenever it is online.
 * Scanning the Photographer Desk QR on a laptop never needs a code; this gate only guards the app itself.
 */
class RovingGateActivity : AppCompatActivity() {

    private lateinit var lic: AppLicence
    private lateinit var messageLabel: TextView
    private lateinit var codeField: EditText
    private lateinit var activateBtn: Button
    private lateinit var retryBtn: Button
    private var busy = false

    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        window.statusBarColor = BG
        window.navigationBarColor = BG
        lic = AppLicence(applicationContext)
        if (lic.status().ok) { openBridge(); return }
        setContentView(buildUi())
        refresh()
    }

    override fun onResume() {
        super.onResume()
        if (::lic.isInitialized && lic.status().ok) openBridge()
    }

    private fun openBridge() {
        startActivity(Intent(this, RovingBridgeActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP))
        finish()
    }

    private fun refresh() {
        val st = lic.status()
        val needsWifi = st.reason == "checkin" || st.reason == "clock"
        messageLabel.text = st.message.ifBlank {
            "Enter your photobooth4u rental code to use Roving DSLR Bridge. It needs Wi-Fi once to activate, then works offline. This does not use up one of your booth device slots."
        }
        messageLabel.setTextColor(if (st.message.isBlank()) MUTED else WARN)
        retryBtn.visibility = if (needsWifi) View.VISIBLE else View.GONE
        codeField.visibility = if (needsWifi && st.reason == "checkin") View.GONE else View.VISIBLE
        activateBtn.visibility = codeField.visibility
    }

    private fun setBusy(b: Boolean) {
        busy = b
        activateBtn.isEnabled = !b
        retryBtn.isEnabled = !b
        activateBtn.text = if (b) "Activating…" else "Activate"
    }

    private fun doActivate() {
        if (busy) return
        val code = codeField.text.toString().trim()
        if (code.isEmpty()) { messageLabel.text = "Type your code first."; messageLabel.setTextColor(ERR); return }
        setBusy(true)
        lic.activate(code, rovingCompanion = true) { ok, err ->
            if (isFinishing || isDestroyed) return@activate
            setBusy(false)
            if (ok) openBridge() else { messageLabel.text = err ?: "Couldn’t activate. Try again."; messageLabel.setTextColor(ERR) }
        }
    }

    private fun doRetry() {
        if (busy) return
        setBusy(true)
        lic.checkin(force = true) { _ ->
            if (isFinishing || isDestroyed) return@checkin
            setBusy(false)
            if (lic.status().ok) openBridge() else refresh()
        }
    }

    private fun roundRect(color: Int, radiusDp: Int, stroke: Int? = null) = GradientDrawable().apply {
        setColor(color); cornerRadius = dp(radiusDp).toFloat()
        if (stroke != null) setStroke(dp(1), stroke)
    }

    private fun buildUi(): View {
        val scroll = ScrollView(this).apply { setBackgroundColor(BG); isFillViewport = true }
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(22), dp(48), dp(22), dp(32))
        }
        scroll.addView(col)

        col.addView(TextView(this).apply {
            text = "📸 Roving DSLR Bridge"
            setTextColor(CREAM); setTypeface(typeface, Typeface.BOLD)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 26f); gravity = Gravity.CENTER
        })
        col.addView(TextView(this).apply {
            text = "Activate with your photobooth4u code"
            setTextColor(MUTED); setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f); gravity = Gravity.CENTER
            setPadding(0, dp(6), 0, dp(22))
        })

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundRect(CARD, 18, BORDER)
            setPadding(dp(18), dp(18), dp(18), dp(18))
        }
        col.addView(card, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

        messageLabel = TextView(this).apply { setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f); setPadding(0, 0, 0, dp(14)) }
        card.addView(messageLabel)

        codeField = EditText(this).apply {
            hint = "Your code (e.g. PBXXXXXXXXXXXX)"
            setHintTextColor(MUTED); setTextColor(CREAM)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            imeOptions = EditorInfo.IME_ACTION_DONE
            setSingleLine(true)
            background = roundRect(0xFF1C1A1E.toInt(), 12, BORDER)
            setPadding(dp(14), dp(12), dp(14), dp(12))
            setOnEditorActionListener { _, id, _ -> if (id == EditorInfo.IME_ACTION_DONE) { doActivate(); true } else false }
        }
        card.addView(codeField)

        activateBtn = Button(this).apply {
            text = "Activate"; setTextColor(Color.WHITE); isAllCaps = false
            background = roundRect(ACCENT, 12)
            setOnClickListener { doActivate() }
        }
        card.addView(activateBtn, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(52)).apply { topMargin = dp(14) })

        retryBtn = Button(this).apply {
            text = "Connected to Wi-Fi — renew now"; setTextColor(CREAM); isAllCaps = false
            background = roundRect(BORDER, 12)
            setOnClickListener { doRetry() }
        }
        card.addView(retryBtn, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(52)).apply { topMargin = dp(10) })

        col.addView(TextView(this).apply {
            text = "Pairing with a laptop Photographer Desk by scanning its QR code never needs a code."
            setTextColor(MUTED); setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f); gravity = Gravity.CENTER
            setPadding(dp(8), dp(18), dp(8), 0)
        })
        return scroll
    }

    companion object {
        private const val BG = 0xFF1C1A1E.toInt()
        private const val CARD = 0xFF262329.toInt()
        private const val BORDER = 0xFF3A3540.toInt()
        private const val ACCENT = 0xFFC93D27.toInt()
        private const val CREAM = 0xFFF5F1EA.toInt()
        private const val MUTED = 0xFFB8B0A8.toInt()
        private const val WARN = 0xFFF5A623.toInt()
        private const val ERR = 0xFFFF7361.toInt()
    }
}
