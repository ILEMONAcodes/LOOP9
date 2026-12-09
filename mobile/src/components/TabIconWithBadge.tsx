import React from 'react';
import { View, StyleSheet, Text } from 'react-native';

interface TabIconWithBadgeProps {
  icon: React.ReactNode;
  showBadge?: boolean | number | string;
  badgeColor?: string;
  badgeSize?: number;
}

export function TabIconWithBadge({
  icon,
  showBadge = false,
  badgeColor = '#FF0000',
  badgeSize = 10,
}: TabIconWithBadgeProps) {
  const isCountBadge = typeof showBadge === 'number' || (typeof showBadge === 'string' && showBadge.length > 0);
  const isVisible = Boolean(showBadge);

  return (
    <View style={styles.container}>
      {icon}
      {isVisible && (
        <View
          style={[
            styles.badgeDot,
            {
              backgroundColor: badgeColor,
              width: isCountBadge ? undefined : badgeSize,
              height: isCountBadge ? Math.max(14, badgeSize + 4) : badgeSize,
              borderRadius: isCountBadge ? 999 : badgeSize / 2,
              minWidth: isCountBadge ? Math.max(14, badgeSize + 4) : undefined,
              paddingHorizontal: isCountBadge ? 4 : 0,
            },
          ]}
        >
          {isCountBadge ? (
            <Text style={styles.badgeText}>{String(showBadge)}</Text>
          ) : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  badgeDot: {
    position: 'absolute',
    top: -2,
    right: -2,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '700',
    textAlign: 'center',
  },
});
