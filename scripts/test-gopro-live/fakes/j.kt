package org.json
class JSONArray(val l:List<Any?>){fun length()=l.size;fun optJSONObject(i:Int)=l[i] as? JSONObject;fun optString(i:Int,d:String="")=l[i]?.toString()?:d;fun optInt(i:Int,d:Int=0)=(l[i] as? Number)?.toInt()?:d}
class JSONObject(){ val m=LinkedHashMap<String,Any?>()
 constructor(t:String):this(){ val p=P(t); m.putAll((p.v() as JSONObject).m) }
 fun opt(k:String)=m[k]; fun has(k:String)=k in m; fun put(k:String,v:Any?):JSONObject{m[k]=v;return this}
 fun optJSONObject(k:String)=m[k] as? JSONObject; fun optJSONArray(k:String)=m[k] as? JSONArray
 fun optString(k:String,d:String="")=m[k]?.toString()?:d; fun optInt(k:String,d:Int=0)=(m[k] as? Number)?.toInt()?:d; fun optLong(k:String,d:Long=0)=(m[k] as? Number)?.toLong()?:d; fun optBoolean(k:String,d:Boolean=false)=m[k] as? Boolean?:d
 private class P(val s:String){var i=0; fun ws(){while(i<s.length&&s[i].isWhitespace())i++}
  fun v():Any?{ws();return when(s[i]){'{'->{i++;val o=JSONObject();ws();if(s[i]=='}'){i++;return o};while(true){ws();val k=str();ws();i++;o.m[k]=v();ws();if(s[i++]=='}')break};o}
   '['->{i++;val l=ArrayList<Any?>();ws();if(s[i]==']'){i++;return JSONArray(l)};while(true){l.add(v());ws();if(s[i++]==']')break};JSONArray(l)}
   '"'->str(); else->{val a=i;while(i<s.length&&s[i] !in ",]} \n")i++;val t=s.substring(a,i);when(t){"true"->true;"false"->false;"null"->null;else->t.toDouble()}}}}
  fun str():String{i++;val a=i;while(s[i]!='"')i++;return s.substring(a,i++)} } }
