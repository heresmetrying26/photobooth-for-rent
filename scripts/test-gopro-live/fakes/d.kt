package android.media
import java.nio.ByteBuffer
class Image{ class Plane(val buffer:ByteBuffer,val rowStride:Int,val pixelStride:Int); val cropRect=android.graphics.Rect(0,0,1280,720)
 val planes=arrayOf(Plane(ByteBuffer.allocate(1280*720),1280,1),Plane(ByteBuffer.allocate(1280*360),1280,2),Plane(ByteBuffer.allocate(1280*360),1280,2)); fun close(){} }
class MediaFormat{fun setInteger(k:String,v:Int){} companion object{const val KEY_MAX_INPUT_SIZE="m";fun createVideoFormat(m:String,w:Int,h:Int)=MediaFormat()}}
class MediaCodec{ class BufferInfo{@JvmField var size=0}; val b=ByteBuffer.allocate(2*1024*1024); var pend=0
 fun configure(f:MediaFormat,a:Any?,c:Any?,x:Int){} fun start(){} fun stop(){} fun release(){}
 fun dequeueInputBuffer(t:Long)=0; fun getInputBuffer(i:Int):ByteBuffer?=b; fun queueInputBuffer(i:Int,o:Int,s:Int,p:Long,f:Int){if(s>0)pend++}
 fun dequeueOutputBuffer(i:BufferInfo,t:Long):Int{ if(pend>0){pend--;i.size=1;return 0}; return INFO_TRY_AGAIN_LATER }
 fun getOutputImage(i:Int):Image?=Image(); fun releaseOutputBuffer(i:Int,r:Boolean){}
 companion object{const val INFO_TRY_AGAIN_LATER=-1;fun createDecoderByType(m:String)=MediaCodec()}}
