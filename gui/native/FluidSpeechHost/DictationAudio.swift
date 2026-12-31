import AVFoundation

func dictationTap(to target: AVAudioFormat, append: @escaping (UnsafeBufferPointer<Float>) -> Void) -> AVAudioNodeTapBlock {
  var converter: AVAudioConverter?
  return { buffer, _ in
    if converter?.inputFormat != buffer.format {
      converter = AVAudioConverter(from: buffer.format, to: target)
      // by default mono conversion keeps only the first input channel.
      converter?.downmix = true
    }
    guard let converter else { return }
    let capacity = AVAudioFrameCount(Double(buffer.frameLength) * target.sampleRate / buffer.format.sampleRate) + 16
    guard let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return }
    var consumed = false
    var error: NSError?
    converter.convert(to: out, error: &error) { _, status in
      if consumed {
        status.pointee = .noDataNow
        return nil
      }
      consumed = true
      status.pointee = .haveData
      return buffer
    }
    guard error == nil, let channel = out.floatChannelData?[0] else { return }
    append(UnsafeBufferPointer(start: channel, count: Int(out.frameLength)))
  }
}
