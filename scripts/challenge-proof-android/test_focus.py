import unittest
from focus import select_focus, activity_is_focused, resumed_lines
P='com.treesus6.skatequest'
APP='mCurrentFocus=Window{abc u0 '+P+'/.MainActivity}'
OTHER='mCurrentFocus=Window{xyz u0 com.android.launcher3/.Launcher}'
class FocusTest(unittest.TestCase):
    def test_missing_windows_falls_back_input(self):
        source, lines=select_focus('unrelated', 'FocusedWindow: name='+P+'/'+P+'.MainActivity', '')
        self.assertEqual(source,'input')
        self.assertTrue(activity_is_focused(lines,P))
    def test_null_falls_back_activities(self):
        source, lines=select_focus('mCurrentFocus=null', 'FocusedWindow: null', APP)
        self.assertEqual(source,'activities')
        self.assertTrue(activity_is_focused(lines,P))
    def test_non_app_never_bypassed(self):
        self.assertFalse(activity_is_focused(select_focus(OTHER,'',APP)[1],P))
    def test_resumed_not_focus(self):
        resumed='topResumedActivity=ActivityRecord{abc '+P+'/.MainActivity}'
        self.assertFalse(activity_is_focused(select_focus('mFocusedApp='+P,'',resumed)[1],P))
        self.assertTrue(resumed_lines(resumed))
    def test_conflicting_windows_fail_closed(self):
        self.assertFalse(activity_is_focused(select_focus(APP+'\n'+OTHER,'','')[1],P))
    def test_other_activity_not_main(self):
        self.assertFalse(activity_is_focused(select_focus(APP.replace('MainActivity','OtherActivity'),'','')[1],P))
    def test_missing(self):
        self.assertEqual(select_focus('','',''),('unavailable',[]))
if __name__=='__main__': unittest.main()
