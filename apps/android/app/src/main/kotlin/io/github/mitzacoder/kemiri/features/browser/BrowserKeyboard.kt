package io.github.mitzacoder.kemiri.features.browser

import android.content.Context
import android.text.InputType.*
import androidx.core.widget.doAfterTextChanged
import android.view.KeyEvent
import android.view.View
import android.view.inputmethod.*
import android.widget.EditText
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.foundation.layout.size
import androidx.compose.ui.unit.dp

/** Only local keystrokes live in this editor, never a remote field value. The
 * platform editor gives the keyboard surrounding text and composing spans. */
// This is an invisible input connection, not a styled or XML-inflated widget.
// The Compose dialog has no AppCompat theme and its editor must accept touch focus.
@android.annotation.SuppressLint("AppCompatCustomView", "ViewConstructor")
internal class PageEditor(context: Context, private val input: BrowserInput) : EditText(context) {
    private val keyboard = context.getSystemService(InputMethodManager::class.java)
    private var committed = ""
    private var composition = ""
    private val synchronize = Runnable { sync() }
    private var active = true
    init {
        isSaveEnabled = false
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        alpha = 0f
        isFocusableInTouchMode = true
        setSingleLine()
        doAfterTextChanged {
            removeCallbacks(synchronize)
            if (active) post(synchronize)
        }
    }

    fun open(kind: String, secret: Boolean) {
        inputType = when {
            secret || kind == "password" -> TYPE_CLASS_TEXT or TYPE_TEXT_VARIATION_PASSWORD or TYPE_TEXT_FLAG_NO_SUGGESTIONS
            kind == "email" -> TYPE_CLASS_TEXT or TYPE_TEXT_VARIATION_EMAIL_ADDRESS
            kind == "url" -> TYPE_CLASS_TEXT or TYPE_TEXT_VARIATION_URI
            kind == "tel" -> TYPE_CLASS_PHONE
            kind == "number" -> TYPE_CLASS_NUMBER or TYPE_NUMBER_FLAG_DECIMAL or TYPE_NUMBER_FLAG_SIGNED
            else -> TYPE_CLASS_TEXT or TYPE_TEXT_FLAG_AUTO_CORRECT
        }
        imeOptions = EditorInfo.IME_FLAG_NO_EXTRACT_UI or EditorInfo.IME_FLAG_NO_FULLSCREEN or
            (if (secret || kind == "password") EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING else 0) or
            when (kind) {
                "search" -> EditorInfo.IME_ACTION_SEARCH
                "text" -> EditorInfo.IME_ACTION_NEXT
                else -> EditorInfo.IME_ACTION_DONE
            }
        requestFocus()
        post { if (active && hasFocus()) keyboard.showSoftInput(this, 0) }
    }

    // IMEs can replace an entire suggestion with a single batched edit, or
    // change just the composing spans. Observe the result, not intermediate calls.
    private fun sync(final: Boolean = false) {
        removeCallbacks(synchronize)
        if (!active) return
        val draft = editableText.toString()
        val start = BaseInputConnection.getComposingSpanStart(editableText)
        val composing = !final && start >= 0 && BaseInputConnection.getComposingSpanEnd(editableText) == draft.length &&
            draft.substring(start).toByteArray().size <= 1024
        val next = if (composing) draft.substring(0,start) else draft
        val pending = if (composing) draft.substring(start) else ""
        if (next != committed) {
            val prefix = next.commonPrefixWith(committed).length
            if (prefix < committed.length) {
                if (composition.isNotEmpty()) input.compose("")
                repeat(committed.codePointCount(prefix,committed.length)) { input.key("Backspace",8) }
            }
            if (next.length > prefix) input.text(next.substring(prefix))
            composition = ""
            committed = next
        }
        if (pending != composition) input.compose(pending)
        composition = pending
    }

    fun finish() {
        sync(final = true)
        BaseInputConnection.removeComposingSpans(editableText)
        committed = ""
        editableText.clear()
        keyboard.restartInput(this)
    }

    fun dispose() {
        active = false
        committed = ""
        composition = ""
        editableText.clear()
        if (hasFocus()) keyboard.hideSoftInputFromWindow(windowToken, 0)
        clearFocus()
    }

    private fun key(code: Int): Boolean {
        if (!active) return false
        if (code !in listOf(KeyEvent.KEYCODE_DEL,KeyEvent.KEYCODE_FORWARD_DEL,KeyEvent.KEYCODE_TAB,KeyEvent.KEYCODE_ENTER,KeyEvent.KEYCODE_DPAD_LEFT,KeyEvent.KEYCODE_DPAD_RIGHT)) return false
        finish()
        when (code) {
            KeyEvent.KEYCODE_DEL -> input.key("Backspace", 8)
            KeyEvent.KEYCODE_FORWARD_DEL -> input.key("Delete", 46)
            KeyEvent.KEYCODE_TAB -> input.key("Tab", 9)
            KeyEvent.KEYCODE_ENTER -> input.key("Enter", 13)
            KeyEvent.KEYCODE_DPAD_LEFT -> input.key("ArrowLeft", 37)
            KeyEvent.KEYCODE_DPAD_RIGHT -> input.key("ArrowRight", 39)
            else -> return false
        }
        return true
    }

    override fun onKeyDown(code: Int, event: KeyEvent): Boolean {
        if (code != KeyEvent.KEYCODE_DEL || editableText.isEmpty()) {
            if (key(code)) return true
        }
        return super.onKeyDown(code, event)
    }

    override fun onCreateInputConnection(info: EditorInfo): InputConnection? {
        val original = super.onCreateInputConnection(info) ?: return null
        return object : InputConnectionWrapper(original, false) {
            override fun finishComposingText(): Boolean {
                val ok = super.finishComposingText()
                post(synchronize)
                return ok
            }
            override fun endBatchEdit(): Boolean {
                val ok = super.endBatchEdit()
                post(synchronize)
                return ok
            }
            override fun deleteSurroundingText(before: Int, after: Int): Boolean {
                if (!active) return false
                val extra = (before - selectionStart.coerceAtLeast(0)).coerceAtLeast(0)
                val ok = super.deleteSurroundingText(before,after)
                if (extra > 0 || after > 0) {
                    sync()
                    repeat(extra) { input.key("Backspace",8) }
                    repeat(after) { input.key("Delete",46) }
                }
                return ok
            }
            override fun performEditorAction(action: Int) =
                key(if (action == EditorInfo.IME_ACTION_NEXT) KeyEvent.KEYCODE_TAB else KeyEvent.KEYCODE_ENTER)
        }
    }
}

@Composable
internal fun BrowserKeyboard(input: BrowserInput, kind: String, sensitive: Boolean, register: (PageEditor?) -> Unit) {
    key(input, kind, sensitive) {
        AndroidView(factory = { PageEditor(it, input).also { editor ->
            register(editor)
            editor.post { editor.open(kind, sensitive) }
        } }, modifier = Modifier.size(1.dp), onRelease = { it.dispose(); register(null) })
    }
}
