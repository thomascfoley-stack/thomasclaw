import { Text, type ColorValue } from "react-native";

// Text glyphs keep the tab bar free of an icon-font dependency.
export function TabGlyph({
  glyph,
  color,
}: {
  glyph: string;
  color: ColorValue;
}) {
  return (
    <Text accessible={false} style={{ color, fontSize: 18 }}>
      {glyph}
    </Text>
  );
}
