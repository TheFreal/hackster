import 'dart:math' as math;

import 'package:flutter/material.dart';

/// Neon Pulse palette, shared with the printed cards (cyan QR on black).
class NeonColors {
  static const background = Color(0xFF050807);
  static const surface = Color(0xFF0B1513);
  static const deep = Color(0xFF00392F);
  static const accent = Color(0xFF4DFFDF);
  static const onAccent = Color(0xFF00221C);
  static const text = Color(0xFFE6FFF9);
  static const textMuted = Color(0xFFA9D9CF);
  static const textFaint = Color(0xFF7FA8A0);
  static const outline = Color(0xFF1F4D44);
}

class NeonFonts {
  static const display = 'BrunoAce';
  static const mono = 'SpaceMono';
}

ThemeData buildNeonTheme() {
  return ThemeData(
    brightness: Brightness.dark,
    useMaterial3: false,
    fontFamily: NeonFonts.mono,
    scaffoldBackgroundColor: NeonColors.background,
    colorScheme: const ColorScheme.dark(
      primary: NeonColors.accent,
      onPrimary: NeonColors.onAccent,
      secondary: NeonColors.accent,
      surface: NeonColors.surface,
      background: NeonColors.background,
    ),
  );
}

/// Screen-relative sizes so the layout uses the whole display, from narrow
/// phones to the square inner screen of a foldable.
class NeonMetrics {
  NeonMetrics._(this.width, this.height, this.contentWidth, this.scale);

  factory NeonMetrics.of(BuildContext context) {
    final mq = MediaQuery.of(context);
    final w = mq.size.width;
    final h = mq.size.height - mq.padding.vertical;
    final scale = math.min(w / 390, h / 780).clamp(0.85, 2.0).toDouble();
    final content = math.min(w * 0.88, h * 0.75);
    return NeonMetrics._(w, h, content, scale);
  }

  /// Usable width and height (inside the system bars).
  final double width, height;

  /// Width of the content column, centered on screen.
  final double contentWidth;

  /// Multiplier for type, buttons and gaps (1.0 on a 390x780 phone).
  final double scale;

  double get sidePadding => (width - contentWidth) / 2;

  double call(double value) => value * scale;
}

/// Large pill button used for the main action on every screen.
class NeonButton extends StatelessWidget {
  const NeonButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.icon,
    this.glow = false,
  });

  final String label;
  final VoidCallback? onPressed;
  final Widget? icon;
  final bool glow;

  @override
  Widget build(BuildContext context) {
    final m = NeonMetrics.of(context);
    final height = m(58);
    return Container(
      height: height,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(height / 2),
        boxShadow: glow
            ? [
                BoxShadow(
                  color: NeonColors.accent.withOpacity(0.35),
                  blurRadius: 30,
                ),
              ]
            : null,
      ),
      child: ElevatedButton(
        onPressed: onPressed,
        style: ElevatedButton.styleFrom(
          backgroundColor: NeonColors.accent,
          foregroundColor: NeonColors.onAccent,
          disabledBackgroundColor: NeonColors.accent.withOpacity(0.4),
          elevation: 0,
          shape: const StadiumBorder(),
          minimumSize: Size.fromHeight(height),
          textStyle: TextStyle(
            fontFamily: NeonFonts.mono,
            fontWeight: FontWeight.w700,
            fontSize: m(16),
          ),
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            if (icon != null) ...[icon!, SizedBox(width: m(10))],
            Text(label),
          ],
        ),
      ),
    );
  }
}

/// Round outlined icon button (restart, skip, torch).
class NeonRoundButton extends StatelessWidget {
  const NeonRoundButton({
    super.key,
    required this.child,
    required this.onPressed,
    required this.tooltip,
    this.active = false,
  });

  final Widget child;
  final VoidCallback? onPressed;
  final String tooltip;
  final bool active;

  @override
  Widget build(BuildContext context) {
    final m = NeonMetrics.of(context);
    return Tooltip(
      message: tooltip,
      child: SizedBox(
        width: m(58),
        height: m(58),
        child: OutlinedButton(
          onPressed: onPressed,
          style: OutlinedButton.styleFrom(
            padding: EdgeInsets.zero,
            shape: const CircleBorder(),
            backgroundColor: active ? NeonColors.accent : Colors.transparent,
            foregroundColor: active ? NeonColors.onAccent : NeonColors.accent,
            side: BorderSide(color: NeonColors.accent.withOpacity(0.45)),
            textStyle: TextStyle(
              fontFamily: NeonFonts.mono,
              fontWeight: FontWeight.w700,
              fontSize: m(15),
            ),
          ),
          child: IconTheme.merge(
            data: IconThemeData(size: m(24)),
            child: child,
          ),
        ),
      ),
    );
  }
}
