//! The desktop's light or dark style, read from the settings portal, so the theme "System" follows it.

/// What the portal's `color-scheme` means for GTK's dark preference: 1 asks for dark, 2 for light, 0 leaves it to the theme.
pub fn prefers_dark(scheme: u32, initial: bool) -> bool {
    match scheme {
        1 => true,
        2 => false,
        _ => initial,
    }
}

/// Starts following the desktop's style; GTK3 reads only its own settings, so the portal's value is copied into them.
pub fn follow_desktop() {
    #[cfg(target_os = "linux")]
    linux::follow();
}

#[cfg(target_os = "linux")]
mod linux {
    use gtk::gio;
    use gtk::glib::{self, Variant};
    use gtk::prelude::*;

    const PORTAL: &str = "org.freedesktop.portal.Desktop";
    const PATH: &str = "/org/freedesktop/portal/desktop";
    const SETTINGS: &str = "org.freedesktop.portal.Settings";
    const NAMESPACE: &str = "org.freedesktop.appearance";
    const KEY: &str = "color-scheme";

    /// The number inside however many variants wrap it.
    fn scheme_of(mut value: Variant) -> Option<u32> {
        for _ in 0..4 {
            if let Some(n) = value.get::<u32>() {
                return Some(n);
            }
            value = value.as_variant()?;
        }
        None
    }

    fn apply(scheme: u32, initial: bool) {
        if let Some(settings) = gtk::Settings::default() {
            let dark = super::prefers_dark(scheme, initial);
            if settings.is_gtk_application_prefer_dark_theme() != dark {
                settings.set_gtk_application_prefer_dark_theme(dark);
            }
        }
    }

    /// Asks once, without waiting, then listens for changes.
    pub fn follow() {
        let Some(settings) = gtk::Settings::default() else { return };
        let initial = settings.is_gtk_application_prefer_dark_theme();
        let Ok(bus) = gio::bus_get_sync(gio::BusType::Session, gio::Cancellable::NONE) else { return };
        bus.signal_subscribe(
            Some(PORTAL), Some(SETTINGS), Some("SettingChanged"), Some(PATH), Some(NAMESPACE),
            gio::DBusSignalFlags::NONE,
            move |_, _, _, _, _, parameters| {
                let (namespace, key, value) = match parameters.get::<(String, String, Variant)>() {
                    Some(triple) => triple,
                    None => return,
                };
                if namespace == NAMESPACE && key == KEY {
                    if let Some(scheme) = scheme_of(value) {
                        apply(scheme, initial);
                    }
                }
            },
        );
        // Older portals have only Read, whose answer is wrapped once more.
        let ask = move |method: &'static str, then: Option<Box<dyn FnOnce()>>| {
            bus.call(
                Some(PORTAL), PATH, SETTINGS, method, Some(&(NAMESPACE, KEY).to_variant()), None,
                gio::DBusCallFlags::NONE, 2000, gio::Cancellable::NONE,
                move |answer: Result<Variant, glib::Error>| match answer.ok().and_then(|v| v.try_child_value(0)).and_then(scheme_of) {
                    Some(scheme) => apply(scheme, initial),
                    None => if let Some(next) = then { next() },
                },
            );
        };
        let fallback = ask.clone();
        ask("ReadOne", Some(Box::new(move || fallback("Read", None))));
    }
}

#[cfg(test)]
mod tests {
    use super::prefers_dark;

    #[test]
    fn dark_light_and_no_preference() {
        assert!(prefers_dark(1, false));
        assert!(!prefers_dark(2, true));
        assert!(prefers_dark(0, true));
        assert!(!prefers_dark(0, false));
        assert!(!prefers_dark(7, false));
    }
}
