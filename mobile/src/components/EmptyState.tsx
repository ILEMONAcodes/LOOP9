import React from 'react';
import { StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import Svg, { Circle, Path, Rect, SvgProps } from 'react-native-svg';

export interface EmptyStateProps {
  icon?: 'todo' | 'material' | 'chat' | 'calendar' | 'project';
  title?: string;
  subtitle?: string;
  style?: StyleProp<ViewStyle>;
  customIcon?: React.ReactNode;
}

export function EmptyState({
  icon = 'todo',
  title,
  subtitle,
  style,
  customIcon,
}: EmptyStateProps) {
  const renderIcon = () => {
    if (customIcon) return customIcon;

    switch (icon) {
      case 'todo':
        return (
          <Svg width={36} height={36} viewBox="0 0 24 24" fill="none">
            <Rect x="4" y="3" width="16" height="18" rx="3" stroke="#8E9CB0" strokeWidth="1.8" />
            <Path d="M8 8h8M8 12h5" stroke="#8E9CB0" strokeWidth="1.8" strokeLinecap="round" />
            <Circle cx="16" cy="15" r="3" stroke="#8E9CB0" strokeWidth="1.8" />
            <Path d="M15 15l1 1 2-2" stroke="#8E9CB0" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
        );
      case 'material':
        return (
          <Svg width={36} height={36} viewBox="0 0 24 24" fill="none">
            <Path
              d="M12 3L3.5 7.5V16.5L12 21L20.5 16.5V7.5L12 3Z"
              stroke="#8E9CB0"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            <Path d="M12 12L3.5 7.5M12 12V21M12 12L20.5 7.5" stroke="#8E9CB0" strokeWidth="1.8" />
          </Svg>
        );
      case 'chat':
        return (
          <Svg width={36} height={36} viewBox="0 0 24 24" fill="none">
            <Path
              d="M20 12C20 7.58 16.42 4 12 4C7.58 4 4 7.58 4 12C4 13.62 4.48 15.13 5.31 16.4L4.2 20.2L8.14 19.16C9.33 19.7 10.63 20 12 20C16.42 20 20 16.42 20 12Z"
              stroke="#8E9CB0"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <Circle cx="9" cy="12" r="1" fill="#8E9CB0" />
            <Circle cx="12" cy="12" r="1" fill="#8E9CB0" />
            <Circle cx="15" cy="12" r="1" fill="#8E9CB0" />
          </Svg>
        );
      case 'calendar':
        return (
          <Svg width={36} height={36} viewBox="0 0 24 24" fill="none">
            <Rect x="3" y="4" width="18" height="17" rx="3" stroke="#8E9CB0" strokeWidth="1.8" />
            <Path d="M16 2v4M8 2v4M3 9h18" stroke="#8E9CB0" strokeWidth="1.8" strokeLinecap="round" />
            <Circle cx="12" cy="14" r="1.5" fill="#8E9CB0" />
          </Svg>
        );
      case 'project':
        return (
          <Svg width={36} height={36} viewBox="0 0 24 24" fill="none">
            <Rect x="3" y="6" width="18" height="14" rx="3" stroke="#8E9CB0" strokeWidth="1.8" />
            <Path d="M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2" stroke="#8E9CB0" strokeWidth="1.8" strokeLinecap="round" />
            <Path d="M10 12h4M12 10v4" stroke="#8E9CB0" strokeWidth="1.8" strokeLinecap="round" />
          </Svg>
        );
      default:
        return null;
    }
  };

  return (
    <View style={[styles.container, style]}>
      <View style={styles.iconCircle}>{renderIcon()}</View>
      {title ? <Text style={styles.title}>{title}</Text> : null}
      {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 36,
    paddingHorizontal: 24,
  },
  iconCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  title: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 15,
    color: '#FFFFFF',
    textAlign: 'center',
    marginBottom: 4,
  },
  subtitle: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 13,
    color: '#94A3B8',
    textAlign: 'center',
    lineHeight: 18,
  },
});
