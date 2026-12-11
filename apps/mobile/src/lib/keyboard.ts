import { useEffect, useState } from "react";
import { Dimensions, Keyboard, LayoutAnimation, Platform, type KeyboardEvent } from "react-native";

/** How much of the display the keyboard covers, from the bottom edge, in points. */
function coveredHeight(event: KeyboardEvent): number {
  // The taller of window and screen: a navigation bar counted in one and not the other then
  // leaves a small gap above the keyboard instead of hiding what sits at the bottom.
  const display = Math.max(Dimensions.get("window").height, Dimensions.get("screen").height);
  const fromTop = event.endCoordinates.screenY;
  return fromTop > 0 ? Math.max(0, display - fromTop) : event.endCoordinates.height;
}

/**
 * The keyboard's height, for screens whose content reaches the bottom edge of the display: pad
 * the bottom by it to keep a composer above the keyboard. Expo apps are edge-to-edge on Android,
 * so the window no longer resizes for the keyboard there; on iOS this also works inside a sheet,
 * where KeyboardAvoidingView's offset would depend on the sheet's position.
 *
 * iOS reports the change as it starts and animates with it; Android reports it once it is done.
 */
export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const animate = (event: KeyboardEvent) => {
      if (Platform.OS !== "ios" || !event.duration) return;
      LayoutAnimation.configureNext({
        duration: event.duration,
        update: { type: LayoutAnimation.Types.keyboard },
      });
    };
    const show = Keyboard.addListener(
      Platform.OS === "ios" ? "keyboardWillChangeFrame" : "keyboardDidShow",
      (event) => {
        animate(event);
        setHeight(coveredHeight(event));
      }
    );
    const hide = Keyboard.addListener(
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide",
      (event) => {
        animate(event);
        setHeight(0);
      }
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return height;
}
