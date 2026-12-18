import 'package:flutter/material.dart';

import '../theme.dart';

/// Small message that slides in from the top without blocking the screen.
class NeonToast extends StatelessWidget {
  const NeonToast({super.key, required this.message, required this.onTap});

  /// Message to show, or null when hidden.
  final String? message;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final m = NeonMetrics.of(context);
    final visible = message != null;
    return SafeArea(
      child: Align(
        alignment: Alignment.topCenter,
        child: Padding(
          padding: EdgeInsets.fromLTRB(m.sidePadding, m(12), m.sidePadding, 0),
          child: IgnorePointer(
            ignoring: !visible,
            child: AnimatedSlide(
              offset: visible ? Offset.zero : const Offset(0, -1.6),
              duration: const Duration(milliseconds: 350),
              curve: visible ? Curves.easeOutBack : Curves.easeInCubic,
              child: AnimatedOpacity(
                opacity: visible ? 1 : 0,
                duration: const Duration(milliseconds: 250),
                child: Semantics(
                  liveRegion: true,
                  child: GestureDetector(
                    onTap: onTap,
                    child: Container(
                      padding: EdgeInsets.symmetric(
                          horizontal: m(18), vertical: m(12)),
                      decoration: BoxDecoration(
                        color: NeonColors.surface,
                        borderRadius: BorderRadius.circular(m(24)),
                        border: Border.all(color: NeonColors.accent),
                        boxShadow: [
                          BoxShadow(
                            color: NeonColors.accent.withOpacity(0.25),
                            blurRadius: m(20),
                          ),
                        ],
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(Icons.info_outline_rounded,
                              color: NeonColors.accent, size: m(20)),
                          SizedBox(width: m(10)),
                          Flexible(
                            child: Text(
                              message ?? '',
                              style: TextStyle(
                                fontSize: m(14),
                                fontWeight: FontWeight.w700,
                                color: NeonColors.text,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
