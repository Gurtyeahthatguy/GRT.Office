//! Hyphenation patterns, apart from the heavier writing tools so a program can carry them alone.

use crate::br;

const HYPH_IT: &str = include_str!("../../dictionaries/hyph_it_IT.dic");
const HYPH_EN: &[u8] = include_bytes!("../../dictionaries/hyph_en_US.dic.br");

/// The hyphenation patterns of a language, as the file holds them, for the page to apply.
#[tauri::command(async)]
pub fn hyphenation_patterns(lang: String) -> Result<Option<String>, String> {
    match lang.split(['-', '_']).next().map(str::to_ascii_lowercase).as_deref() {
        Some("it") => Ok(Some(HYPH_IT.to_string())),
        Some("en") => br::text(HYPH_EN).map(Some),
        _ => Ok(None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gives_hyphenation_patterns() {
        assert!(hyphenation_patterns("it-IT".into()).unwrap().unwrap().starts_with("UTF-8"));
        assert!(hyphenation_patterns("en".into()).unwrap().unwrap().contains("LEFTHYPHENMIN"));
        assert_eq!(hyphenation_patterns("fr".into()).unwrap(), None);
    }
}
