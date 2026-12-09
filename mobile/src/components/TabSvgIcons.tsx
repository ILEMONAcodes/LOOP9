import React from 'react';
import Svg, { Circle, Path, SvgProps } from 'react-native-svg';

import { ColorValue } from 'react-native';

export interface TabIconProps extends Omit<SvgProps, 'color'> {
  color?: ColorValue | string;
  size?: number;
}

// 1. Clock (Start) Icon
export function ClockIcon({ color = '#2E4BA4', size = 26, ...props }: TabIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 26 26" fill="none" {...props}>
      <Circle cx="13" cy="12.9998" r="7.58333" stroke={color} strokeWidth="2" />
      <Path
        d="M6.46178 3.39765C5.72704 3.59453 5.05707 3.98134 4.5192 4.5192C3.98134 5.05707 3.59453 5.72704 3.39765 6.46178"
        strokeWidth="2"
        strokeLinecap="round"
        stroke={color}
      />
      <Path
        d="M19.5382 3.39765C20.273 3.59453 20.9429 3.98134 21.4808 4.5192C22.0187 5.05707 22.4055 5.72704 22.6023 6.46178"
        strokeWidth="2"
        strokeLinecap="round"
        stroke={color}
      />
      <Path
        d="M13 8.6665V12.7498C13 12.8879 13.1119 12.9998 13.25 12.9998H16.25"
        strokeWidth="2"
        strokeLinecap="round"
        stroke={color}
      />
    </Svg>
  );
}

// 2. File (To-Do) Icon
export function FileIcon({ color = '#2E4BA4', size = 24, ...props }: TabIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" {...props}>
      <Path
        d="M9 3H13.1716C13.5803 3 13.7847 3 13.9685 3.07612C14.1522 3.15224 14.2968 3.29676 14.5858 3.58579L18.4142 7.41421C18.7032 7.70324 18.8478 7.84776 18.9239 8.03153C19 8.2153 19 8.41968 19 8.82843V17C19 18.8856 19 19.8284 18.4142 20.4142C17.8284 21 16.8856 21 15 21H9C7.11438 21 6.17157 21 5.58579 20.4142C5 19.8284 5 18.8856 5 17V7C5 5.11438 5 4.17157 5.58579 3.58579C6.17157 3 7.11438 3 9 3Z"
        strokeWidth="2"
        stroke={color}
      />
      <Path d="M9 13L15 13" strokeWidth="2" strokeLinecap="round" stroke={color} />
      <Path d="M9 17L13 17" strokeWidth="2" strokeLinecap="round" stroke={color} />
      <Path
        d="M13 3V7C13 7.94281 13 8.41421 13.2929 8.70711C13.5858 9 14.0572 9 15 9H19"
        strokeWidth="2"
        stroke={color}
      />
    </Svg>
  );
}

// 3. Flask (Material) Icon
export function FlaskIcon({ color = '#2E4BA4', size = 24, ...props }: TabIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" {...props}>
      <Path
        d="M15 5V11.6972C15 11.8946 15.0584 12.0877 15.1679 12.2519L19.9635 19.4453C20.4066 20.1099 19.9302 21 19.1315 21H4.86852C4.06982 21 3.59343 20.1099 4.03647 19.4453L8.83205 12.2519C8.94156 12.0877 9 11.8946 9 11.6972V5"
        strokeWidth="2"
        strokeLinejoin="round"
        stroke={color}
      />
      <Path
        d="M16.9 18.2L14.8 15.4C14.6111 15.1482 14.3148 15 14 15H10C9.68524 15 9.38885 15.1482 9.2 15.4L7.1 18.2C6.85279 18.5296 7.08798 19 7.5 19H16.5C16.912 19 17.1472 18.5296 16.9 18.2Z"
        fill={color}
      />
      <Path
        d="M7 5H17"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke={color}
      />
    </Svg>
  );
}

// 4. Chat Icon
export function ChatIcon({ color = '#2E4BA4', size = 24, ...props }: TabIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" {...props}>
      <Path
        d="M12 20H17.0909C17.9375 20 18.3608 20 18.6989 19.8739C19.2424 19.6712 19.6712 19.2424 19.8739 18.6989C20 18.3608 20 17.9375 20 17.0909V12C20 7.58172 16.4183 4 12 4V4C7.58172 4 4 7.58172 4 12V12C4 16.4183 7.58172 20 12 20Z"
        strokeWidth="2"
        stroke={color}
      />
      <Path
        d="M9 11L15 11"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke={color}
      />
      <Path
        d="M12 15H15"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke={color}
      />
    </Svg>
  );
}

// 5. Profile Icon
export function ProfileIcon({ color = '#2E4BA4', size = 21, ...props }: TabIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 21 21" fill="none" {...props}>
      <Path
        d="M10.919 2C13.0619 2 14.7989 3.73707 14.7989 5.87988C14.7989 8.02275 13.0619 9.75977 10.919 9.75977C8.77623 9.7597 7.03915 8.02271 7.03915 5.87988C7.03922 3.73711 8.77626 2.00006 10.919 2ZM8.29414 11.1428C6.36436 10.1784 5.03915 8.18393 5.03915 5.87988C5.03922 2.63254 7.6717 6.28794e-05 10.919 0C14.1664 0 16.7989 2.6325 16.7989 5.87988C16.7989 8.29336 15.3449 10.3672 13.2651 11.2731C17.7225 12.4382 21 16.3517 21 21H0C0 16.1594 3.55427 12.1156 8.29414 11.1428ZM2.26465 19C3.19451 15.5465 6.47586 12.9199 10.5 12.9199C14.5241 12.9199 17.8055 15.5465 18.7354 19H2.26465Z"
        fillRule="evenodd"
        clipRule="evenodd"
        fill={color}
      />
    </Svg>
  );
}

// 6. Road Icon
export function RoadIcon({ color = '#33363F', size = 24, ...props }: TabIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" {...props}>
      <Path
        d="M11.9274 14.6574L9.09557 20.7929C9.06626 20.8564 9.0516 20.8882 9.05748 20.9067C9.06256 20.9227 9.07533 20.9351 9.09149 20.9396C9.11014 20.9449 9.14142 20.9293 9.20399 20.898L11.9642 19.5179C11.9773 19.5113 11.9839 19.508 11.9908 19.5068C11.9969 19.5056 12.0031 19.5056 12.0092 19.5068C12.0161 19.508 12.0227 19.5113 12.0358 19.5179L14.796 20.898C14.8586 20.9293 14.8899 20.9449 14.9085 20.9396C14.9247 20.9351 14.9374 20.9227 14.9425 20.9067C14.9484 20.8882 14.9337 20.8564 14.9044 20.7929L12.0726 14.6574C12.0495 14.6073 12.038 14.5822 12.022 14.5744C12.0081 14.5676 11.9919 14.5676 11.978 14.5744C11.962 14.5822 11.9505 14.6073 11.9274 14.6574Z"
        strokeWidth="2"
        strokeLinecap="round"
        stroke={color}
      />
      <Path d="M4 18L7 4" strokeWidth="2" strokeLinecap="round" stroke={color} />
      <Path d="M20 18L17 4" strokeWidth="2" strokeLinecap="round" stroke={color} />
      <Path d="M12 11L12 9" strokeWidth="2" strokeLinecap="round" stroke={color} />
      <Path d="M12 6L12 4" strokeWidth="2" strokeLinecap="round" stroke={color} />
    </Svg>
  );
}

