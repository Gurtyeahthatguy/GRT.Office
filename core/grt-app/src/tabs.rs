//! Documents in tabs: each one its own webview in the program's one window, the one in front shown and the others hidden.

use std::collections::HashMap;

/// The event every page receives when the tabs change.
pub const TABS_CHANGED: &str = "grt://tabs";

/// The event the backend receives when a tab is gone, with its label, so what it held for the tab can go too.
pub const TAB_CLOSED: &str = "grt://tab-closed";

/// The webview the window is made with.
pub const FIRST: &str = "main";

/// The most tabs a window keeps; each is a webview and its own page process.
pub const MOST: usize = 24;

/// The tabs of the window, in the order shown.
#[derive(Debug, Default)]
pub struct Strip {
    order: Vec<String>,
    titles: HashMap<String, String>,
    files: HashMap<String, String>,
    active: Option<String>,
    next: u32,
    /// The window is closing, one tab with unsaved work after another.
    pub closing: bool,
}

impl Strip {
    fn ensure_first(&mut self) {
        if self.order.is_empty() && self.next == 0 {
            self.order.push(FIRST.to_string());
            self.active = Some(FIRST.to_string());
        }
    }

    /// Labels in order.
    pub fn labels(&mut self) -> Vec<String> {
        self.ensure_first();
        self.order.clone()
    }

    /// The tab in front.
    pub fn active(&mut self) -> Option<String> {
        self.ensure_first();
        self.active.clone()
    }

    /// Makes room for a new tab after the one in front and returns its label, or nothing when the window is full.
    pub fn add(&mut self, file: Option<String>) -> Option<String> {
        self.ensure_first();
        if self.order.len() >= MOST {
            return None;
        }
        self.next += 1;
        let label = format!("tab-{}", self.next);
        let at = self
            .active
            .as_ref()
            .and_then(|active| self.order.iter().position(|l| l == active))
            .map_or(self.order.len(), |i| i + 1);
        self.order.insert(at, label.clone());
        if let Some(file) = file {
            self.files.insert(label.clone(), file);
        }
        Some(label)
    }

    /// Brings a tab to the front; false when there is no such tab.
    pub fn activate(&mut self, label: &str) -> bool {
        self.ensure_first();
        if !self.order.iter().any(|l| l == label) {
            return false;
        }
        self.active = Some(label.to_string());
        true
    }

    /// Takes a tab away and returns the one to show in its place, if it was in front.
    pub fn remove(&mut self, label: &str) -> Option<String> {
        self.ensure_first();
        let at = self.order.iter().position(|l| l == label)?;
        self.order.remove(at);
        self.titles.remove(label);
        self.files.remove(label);
        if self.active.as_deref() != Some(label) {
            return None;
        }
        let next = self.order.get(at).or_else(|| self.order.last()).cloned();
        self.active = next.clone();
        next
    }

    /// The tab after or before the one in front, going round.
    pub fn step(&mut self, forward: bool) -> Option<String> {
        self.ensure_first();
        let count = self.order.len();
        let at = self.active.as_ref().and_then(|a| self.order.iter().position(|l| l == a))?;
        let next = if forward { (at + 1) % count } else { (at + count - 1) % count };
        self.order.get(next).cloned()
    }

    /// Records a tab's title; returns whether it is the one in front.
    pub fn title(&mut self, label: &str, title: &str) -> bool {
        self.ensure_first();
        if !self.order.iter().any(|l| l == label) {
            return false;
        }
        let title: String = title.chars().take(200).collect();
        self.titles.insert(label.to_string(), title);
        self.active.as_deref() == Some(label)
    }

    /// The title of a tab, as its page last gave it.
    pub fn title_of(&self, label: &str) -> String {
        self.titles.get(label).cloned().unwrap_or_default()
    }

    /// The file a new tab was opened for, given once.
    pub fn take_file(&mut self, label: &str) -> Option<String> {
        self.files.remove(label)
    }

    /// What the pages show: the tabs with their titles and the one in front.
    pub fn describe(&mut self) -> serde_json::Value {
        let tabs: Vec<_> = self
            .labels()
            .iter()
            .map(|label| serde_json::json!({ "label": label, "title": self.title_of(label) }))
            .collect();
        serde_json::json!({ "tabs": tabs, "active": self.active })
    }

    /// How many tabs are open.
    pub fn len(&mut self) -> usize {
        self.ensure_first();
        self.order.len()
    }

    /// Whether no tab is open.
    pub fn is_empty(&mut self) -> bool {
        self.len() == 0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_first_tab_is_the_window_webview() {
        let mut strip = Strip::default();
        assert_eq!(strip.labels(), vec!["main"]);
        assert_eq!(strip.active().as_deref(), Some("main"));
    }

    #[test]
    fn a_new_tab_goes_after_the_one_in_front_and_keeps_its_file_for_its_page() {
        let mut strip = Strip::default();
        let a = strip.add(Some("/d/a.grt".into())).unwrap();
        let b = strip.add(None).unwrap();
        assert_eq!(strip.labels(), vec!["main", &b, &a]);
        assert_eq!(strip.take_file(&a).as_deref(), Some("/d/a.grt"));
        assert_eq!(strip.take_file(&a), None);
        assert!(strip.activate(&a));
        let c = strip.add(None).unwrap();
        assert_eq!(strip.labels(), vec!["main", &b, &a, &c]);
        assert!(!strip.activate("tab-99"));
    }

    #[test]
    fn closing_the_tab_in_front_shows_its_neighbour_and_labels_are_never_reused() {
        let mut strip = Strip::default();
        let a = strip.add(None).unwrap();
        let b = strip.add(None).unwrap();
        strip.activate(&b);
        assert_eq!(strip.labels(), vec!["main", &b, &a]);
        assert_eq!(strip.remove(&b).as_deref(), Some(a.as_str()));
        assert_eq!(strip.remove("main"), None);
        assert_eq!(strip.active().as_deref(), Some(a.as_str()));
        assert_eq!(strip.remove(&a), None);
        assert!(strip.is_empty());
        assert_eq!(strip.add(None).as_deref(), Some("tab-3"));
    }

    #[test]
    fn stepping_goes_round_and_titles_are_kept_short() {
        let mut strip = Strip::default();
        let a = strip.add(None).unwrap();
        assert_eq!(strip.step(true).as_deref(), Some(a.as_str()));
        assert_eq!(strip.step(false).as_deref(), Some(a.as_str()));
        strip.activate(&a);
        assert_eq!(strip.step(true).as_deref(), Some("main"));
        assert!(strip.title(&a, &"x".repeat(500)));
        assert!(!strip.title("main", "Letter"));
        assert_eq!(strip.title_of(&a).len(), 200);
        assert_eq!(strip.describe()["tabs"][0]["title"], "Letter");
    }

    #[test]
    fn a_window_holds_a_bounded_number_of_tabs() {
        let mut strip = Strip::default();
        for _ in 1..MOST {
            assert!(strip.add(None).is_some());
        }
        assert_eq!(strip.add(None), None);
    }
}
