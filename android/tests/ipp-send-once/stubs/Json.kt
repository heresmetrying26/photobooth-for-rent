package org.json
// Just enough of org.json for printIpp.
class JSONObject() {
    private val m = LinkedHashMap<String, Any?>()
    constructor(s: String) : this() { Regex("\"(\\w+)\":(\"([^\"]*)\"|true|false|-?\\d+)").findAll(s).forEach { m[it.groupValues[1]] = it.groupValues[2].let { v -> if (v.startsWith("\"")) it.groupValues[3] else v.toBooleanStrictOrNull() ?: v.toLong() } } }
    fun put(k: String, v: Any?): JSONObject { m[k] = v; return this }
    fun optString(k: String, d: String = "") = m[k]?.toString() ?: d
    fun optBoolean(k: String, d: Boolean = false) = m[k] as? Boolean ?: d
    fun optInt(k: String, d: Int = 0) = (m[k] as? Number)?.toInt() ?: d
    fun optLong(k: String, d: Long = 0) = (m[k] as? Number)?.toLong() ?: d
    fun has(k: String) = k in m
    private fun q(s: String) = "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n") + "\""
    override fun toString() = m.entries.joinToString(",", "{", "}") { (k, v) -> q(k) + ":" + if (v is String) q(v) else v.toString() }
    companion object { fun quote(s: String) = JSONObject().q(s) }
}
class JSONArray(private val a: List<String>) {
    constructor(s: String) : this(Regex("\"([^\"]*)\"").findAll(s).map { it.groupValues[1] }.toList())
    fun length() = a.size
    fun getString(i: Int) = a[i]
    override fun toString() = a.joinToString(",", "[", "]") { JSONObject.quote(it) }
}
