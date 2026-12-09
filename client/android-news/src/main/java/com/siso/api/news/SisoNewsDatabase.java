package com.siso.api.news;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.room.Database;
import androidx.room.Room;
import androidx.room.RoomDatabase;

@Database(
    entities = {NewsEntity.class, NewsPageEntity.class},
    version = 1,
    exportSchema = false
)
public abstract class SisoNewsDatabase extends RoomDatabase {
    private static volatile SisoNewsDatabase instance;

    public abstract NewsDao newsDao();

    @NonNull
    public static SisoNewsDatabase getInstance(@NonNull Context context) {
        SisoNewsDatabase current = instance;
        if (current != null) return current;
        synchronized (SisoNewsDatabase.class) {
            current = instance;
            if (current == null) {
                current = Room.databaseBuilder(
                    context.getApplicationContext(),
                    SisoNewsDatabase.class,
                    "siso-news.db"
                ).build();
                instance = current;
            }
        }
        return current;
    }
}
