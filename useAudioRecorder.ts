import { useState, useRef, useCallback, useEffect } from 'react';
import { Platform } from 'react-native';
import { Audio } from 'expo-av';

const BUFFER_SIZE = 100;
const UPDATE_INTERVAL = 100; // 每100毫秒更新一次音量数据
const MIN_DB = -60;
const MAX_DB = 0;

interface UseAudioRecorderReturn {
  isRecording: boolean;
  volumeData: number[];
  startRecording: () => Promise<void>;
  stopRecording: () => Promise<void>;
  error: string | null;
}

export const useAudioRecorder = (): UseAudioRecorderReturn => {
  const [isRecording, setIsRecording] = useState(false);
  const [volumeData, setVolumeData] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  
  const recordingRef = useRef<Audio.Recording | null>(null);
  const isRecordingRef = useRef(false);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const volumeBufferRef = useRef<number[]>([]);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);

  // 计算 Web 音频时域数据的音量（RMS）
  const calculateVolume = useCallback((audioData: Uint8Array): number => {
    let sum = 0;
    for (let i = 0; i < audioData.length; i++) {
      const value = (audioData[i] - 128) / 128; // 归一化到 -1 到 1
      sum += value * value;
    }
    const rms = Math.sqrt(sum / audioData.length);
    // Web 麦克风 RMS 通常较小，做轻度增益 + 非线性映射让波形更明显
    const boosted = Math.max(0, Math.min(1, rms * 12));
    return Math.pow(boosted, 0.65);
  }, []);

  // 把 dBFS 映射到 0-1，便于驱动波形高度
  const normalizeDb = useCallback((db: number): number => {
    const clamped = Math.max(MIN_DB, Math.min(MAX_DB, db));
    const normalized = (clamped - MIN_DB) / (MAX_DB - MIN_DB);
    return Math.max(0, Math.min(1, normalized));
  }, []);

  const pushVolume = useCallback((volume: number) => {
    volumeBufferRef.current = [...volumeBufferRef.current, volume].slice(-BUFFER_SIZE);
    setVolumeData([...volumeBufferRef.current]);
  }, []);

  const cleanupMediaResources = useCallback(async () => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }

    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }

    analyserRef.current = null;

    if (audioContextRef.current) {
      await audioContextRef.current.close();
      audioContextRef.current = null;
    }
  }, []);

  const startRecording = useCallback(async () => {
    try {
      setError(null);
      volumeBufferRef.current = [];
      setVolumeData([]);
      
      // 请求麦克风权限
      const { status } = await Audio.requestPermissionsAsync();
      if (status !== 'granted') {
        setError('需要麦克风权限');
        return;
      }

      // 设置音频模式
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
      });

      // Web 端用 AnalyserNode 获取实时输入音量；原生端用 metering
      if (Platform.OS === 'web' && typeof window !== 'undefined' && window.navigator.mediaDevices) {
        // 获取媒体流
        const stream = await window.navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;

        // 创建音频上下文
        const BrowserAudioContext =
          window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!BrowserAudioContext) {
          setError('当前浏览器不支持实时音量分析');
          return;
        }
        audioContextRef.current = new BrowserAudioContext();
        if (audioContextRef.current.state === 'suspended') {
          await audioContextRef.current.resume();
        }

        // 创建分析器
        analyserRef.current = audioContextRef.current.createAnalyser();
        analyserRef.current.fftSize = 512;

        // 连接媒体流到分析器
        const source = audioContextRef.current.createMediaStreamSource(stream);
        source.connect(analyserRef.current);

        const { recording } = await Audio.Recording.createAsync(
          Audio.RecordingOptionsPresets.HIGH_QUALITY
        );
        recordingRef.current = recording;
        isRecordingRef.current = true;
        setIsRecording(true);
        startRealTimeVolumeAnalysis();
      } else {
        const { recording } = await Audio.Recording.createAsync(
          Audio.RecordingOptionsPresets.HIGH_QUALITY,
          (status) => {
            if (!status.isRecording) {
              return;
            }

            if (typeof status.metering === 'number') {
              pushVolume(normalizeDb(status.metering));
            } else {
              // 个别机型不返回 metering，保持一条低振幅基线，避免 UI 冻结
              pushVolume(0.03);
            }
          },
          UPDATE_INTERVAL
        );
        recordingRef.current = recording;
        isRecordingRef.current = true;
        setIsRecording(true);
      }

    } catch (err) {
      isRecordingRef.current = false;
      setError('启动录音失败: ' + (err as Error).message);
    }
  }, [normalizeDb, pushVolume]);

  const startRealTimeVolumeAnalysis = useCallback(() => {
    // 清除之前的定时器
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }

    // 使用 setInterval 来定期更新音量数据
    intervalRef.current = setInterval(() => {
      if (!isRecordingRef.current || !analyserRef.current) {
        // 如果录音已停止或分析器不存在，清除定时器
        if (intervalRef.current) {
          clearInterval(intervalRef.current);
          intervalRef.current = null;
        }
        return;
      }
      
      // 获取音频数据（使用时域数据而不是频率数据）
      const bufferLength = analyserRef.current.fftSize;
      const dataArray = new Uint8Array(bufferLength);
      analyserRef.current.getByteTimeDomainData(dataArray);

      // 计算音量
      const volume = calculateVolume(dataArray);

      pushVolume(volume);
    }, UPDATE_INTERVAL);
  }, [calculateVolume, pushVolume]);

  const stopRecording = useCallback(async () => {
    try {
      // 停止录音
      if (recordingRef.current) {
        await recordingRef.current.stopAndUnloadAsync();
        recordingRef.current = null;
      }
      
      await cleanupMediaResources();

      // 重置状态
      isRecordingRef.current = false;
      setIsRecording(false);
      volumeBufferRef.current = [];
      setVolumeData([]);
      
    } catch (err) {
      setError('停止录音失败: ' + (err as Error).message);
    }
  }, [cleanupMediaResources]);

  // 组件卸载时清理
  useEffect(() => {
    return () => {
      stopRecording();
    };
  }, [stopRecording]);

  return {
    isRecording,
    volumeData,
    startRecording,
    stopRecording,
    error,
  };
};