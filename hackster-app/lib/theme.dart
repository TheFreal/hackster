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

/// Centers screen content and keeps it phone-width on wide displays
/// (foldables, tablets).
class NeonContent extends StatelessWidget {
  const NeonContent({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 480),
        child: child,
      ),
    );
  }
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
    return Container(
      height: 58,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(29),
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
          minimumSize: const Size.fromHeight(58),
          textStyle: const TextStyle(
            fontFamily: NeonFonts.mono,
            fontWeight: FontWeight.w700,
            fontSize: 16,
          ),
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            if (icon != null) ...[icon!, const SizedBox(width: 10)],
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
    return Tooltip(
      message: tooltip,
      child: SizedBox(
        width: 58,
        height: 58,
        child: OutlinedButton(
          onPressed: onPressed,
          style: OutlinedButton.styleFrom(
            padding: EdgeInsets.zero,
            shape: const CircleBorder(),
            backgroundColor: active ? NeonColors.accent : Colors.transparent,
            foregroundColor: active ? NeonColors.onAccent : NeonColors.accent,
            side: BorderSide(color: NeonColors.accent.withOpacity(0.45)),
            textStyle: const TextStyle(
              fontFamily: NeonFonts.mono,
              fontWeight: FontWeight.w700,
              fontSize: 14,
            ),
          ),
          child: child,
        ),
      ),
    );
  }
}
