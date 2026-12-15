package com.ghostai.assistant.voice

/**
 * Token token gelen metin akışını cümle sınırlarında böler;
 * böylece ilk cümle tamamlanır tamamlanmaz TTS okumaya başlar.
 */
class SentenceChunker {
    private val buffer = StringBuilder()

    fun appendAndExtractSentences(delta: String): List<String> {
        if (delta.isEmpty()) return emptyList()
        buffer.append(delta)
        val extracted = mutableListOf<String>()

        while (true) {
            val idx = findSentenceBoundary(buffer)
            if (idx < 0) break
            val sentence = buffer.substring(0, idx + 1).trim()
            buffer.delete(0, idx + 1)
            if (sentence.length >= 2) {
                extracted.add(cleanForSpeech(sentence))
            }
        }
        return extracted
    }

    fun flushRemaining(): String? {
        val tail = buffer.toString().trim()
        buffer.setLength(0)
        return tail.takeIf { it.isNotEmpty() }?.let(::cleanForSpeech)
    }

    fun reset() {
        buffer.setLength(0)
    }

    private fun findSentenceBoundary(sb: CharSequence): Int {
        for (i in 0 until sb.length) {
            val ch = sb[i]
            if (ch == '.' || ch == '!' || ch == '?' || ch == '\n') {
                // Ondalık sayıları (örn. 3.14) bölme
                if (ch == '.' && i > 0 && i + 1 < sb.length &&
                    sb[i - 1].isDigit() && sb[i + 1].isDigit()
                ) {
                    continue
                }
                if (i >= 4 || ch == '\n') {
                    return i
                }
            }
        }
        // Çok uzun virgüllü cümlelerde gecikmeyi düşürmek için 140+ karakterde virgülden böl
        if (sb.length >= 140) {
            val commaIdx = sb.indexOf(',', startIndex = 60)
            if (commaIdx in 60 until sb.length) return commaIdx
        }
        return -1
    }

    private fun cleanForSpeech(raw: String): String {
        return raw
            .replace("```", " ")
            .replace("**", "")
            .replace("__", "")
            .replace("`", "")
            .replace(Regex("\\s+"), " ")
            .trim()
    }
}
