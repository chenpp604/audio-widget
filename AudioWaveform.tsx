import React, { useRef, useEffect, useCallback } from 'react';
import {
  View,
  StyleSheet,
  Animated,
  Dimensions,
  LayoutChangeEvent,
} from 'react-native';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

interface AudioWaveformProps {
  data: number[];
  barWidth?: number;
  barGap?: number;
  minHeight?: number;
  maxHeight?: number;
  barColor?: string;
  animationDuration?: number;
  backgroundColor?: string;
}

const AudioWaveform: React.FC<AudioWaveformProps> = ({
  data,
  barWidth = 4,
  barGap = 6,
  minHeight = 12,
  maxHeight = 58,
  barColor = '#FFFFFF',
  animationDuration = 100,
  backgroundColor = 'transparent',
}) => {
  const containerWidth = useRef(SCREEN_WIDTH);
  const animatedValues = useRef<Animated.Value[]>([]);

  const maxBars = Math.ceil(containerWidth.current / (barWidth + barGap));

  useEffect(() => {
    while (animatedValues.current.length < maxBars) {
      animatedValues.current.push(new Animated.Value(minHeight));
    }
  }, [maxBars, minHeight]);

  useEffect(() => {
    // 只有当数据长度大于0时才执行动画
    if (data.length === 0) return;
    
    const displayData = data.slice(-maxBars);
    const animations: Animated.CompositeAnimation[] = [];
    
    for (let i = 0; i < maxBars; i++) {
      const dataIndex = displayData.length - maxBars + i;
      const value = dataIndex >= 0 ? displayData[dataIndex] : 0;
      const targetHeight = minHeight + value * (maxHeight - minHeight);
      
      // 确保动画值存在
      if (animatedValues.current[i]) {
        animations.push(
          Animated.spring(animatedValues.current[i], {
            toValue: targetHeight,
            useNativeDriver: false,
            friction: 8,
            tension: 40,
          })
        );
      }
    }

    if (animations.length > 0) {
      Animated.parallel(animations).start();
    }
  }, [data, maxBars, minHeight, maxHeight]);

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    containerWidth.current = event.nativeEvent.layout.width;
  }, []);

  const renderBars = () => {
    const bars = [];
    for (let i = 0; i < maxBars; i++) {
      bars.push(
        <Animated.View
          key={i}
          style={[
            styles.bar,
            {
              width: barWidth,
              backgroundColor: barColor,
              height: animatedValues.current[i] || minHeight,
              marginHorizontal: barGap / 2,
            },
          ]}
        />
      );
    }
    return bars;
  };

  return (
    <View
      style={[
        styles.container,
        { backgroundColor, height: maxHeight },
      ]}
      onLayout={onLayout}
    >
      <View style={styles.barsContainer}>
        {renderBars()}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: '100%',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  barsContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    height: '100%',
  },
  bar: {
    borderRadius: 2,
  },
});

export default AudioWaveform;
